# Backend prompt: Recycle Bin, watermarked certificates, enforced sign-in code, goal ids

Paste this whole file into Claude Code in the repository that holds `amplify/`. The frontend is already written against it (see `BACKEND_CHANGES.md` section C for the background). Do not rename any model, field, mutation or key below: the frontend checks for these exact names in `amplify_outputs.json`.

---

You are updating the AWS Amplify Gen 2 backend of SacraDigit (Our Lady of Fatima Parish). Read `amplify/data/resource.ts`, `amplify/auth/resource.ts`, `amplify/storage/resource.ts` and `amplify/functions/` first. Match how the existing custom operations are built (`setServerRole`, `loginCode`, `submitDonation`): `allow.authenticated()` or a group list, return `a.json()` shaped `{ "success": true, "data": ... }` or `{ "success": false, "error": "<a sentence for the person>" }`, and grant each function access with `allow.resource(fn)`.

## Rules

- Work on a new branch. Do not deploy to production, and do not delete or rewrite any data.
- Every new field is optional so existing rows stay valid.
- Four independent parts below. Do them in order, run the type check and `npx ampx sandbox` validation after each, and stop and report if one cannot be done. Part 1 is the priority.
- After deploying, the frontend needs the refreshed `amplify_outputs.json` committed to its repo (the frontend decides what to use from that file).

---

## Part 1: Recycle Bin (30-day archive)

When staff delete a record, the browser first saves a full copy in `ArchivedItem`, then deletes the original. Staff can restore it for 30 days; after that it is removed for good.

### 1a. Model

```ts
ArchivedItem: a.model({
  sourceModel: a.string().required(),  // 'ParishRecord', 'Announcement', 'CloudFile', ...
  sourceId: a.string().required(),     // the id the record had; reused when restored
  label: a.string().required(),        // 'Announcement — Easter Schedule'
  snapshot: a.json().required(),       // the whole row as JSON text (can be large: stay under DynamoDB's 400 KB item limit)
  filePath: a.string(),                // CloudFile only: the S3 object to remove when purged
  deletedBy: a.string(),               // 'Maria Cruz · Head Admin'
  deletedAt: a.datetime().required(),
  purgeAfter: a.datetime().required(), // deletedAt + 30 days
}).authorization((allow) => [
  allow.groups(['admin', 'staff', 'itech']).to(['create', 'read', 'update', 'delete']),
  allow.groups(['media']).to(['create', 'delete']),  // Media can delete things but cannot browse the bin
]),
```

- Parishioners get NO access. A parishioner cancelling their own request is never archived.
- Add a secondary index on `purgeAfter` if it keeps the purge below from scanning the table.

### 1b. Scheduled purge

```ts
export const purgeArchive = defineFunction({ name: 'purge-archive', schedule: 'every 24h' });
```

For each `ArchivedItem` whose `purgeAfter` is before now:

1. If `filePath` is set and NO `ParishRecord` has `fileURL` equal to it, delete that S3 object. If one does, keep the object (a certificate scan may share it).
2. Delete the `ArchivedItem` row.

Grant it read on `ParishRecord`, full access on `ArchivedItem`, and delete on the storage paths that `CloudFile.url` can point to. Process in pages, and log ONE `AccessLog` row per run ("Recycle Bin: removed N items older than 30 days"), not one per item. A failure on one item must not stop the rest.

### 1c. Do not archive

`PaymentRecord`, `AccessLog`, `ParishSettings`, `Donation`, `TwoFactor`, `ConsentRecord` are not archived by the frontend and should not become deletable by any staff group if they aren't already.

---

## Part 2: Watermarked certificate copy (server side)

Today the browser stamps "SYSTEM GENERATED" on a certificate before a parishioner sees it, but parishioners can still read the clean PNG's signed link from the network tab. Close that.

System-generated certificates are PNGs at `certificateUploads/<type>_<timestamp>.png` where `<type>` is `baptismal`, `confirmation`, `first_communion`, `marriage` or `death`. Anything else under `certificateUploads/` is a scan staff uploaded by hand and must NOT be stamped.

### 2a. Query

```ts
viewCertificate: a.query()
  .arguments({ requestId: a.string().required() })
  .returns(a.json())
  .authorization((allow) => [allow.authenticated()])
  .handler(a.handler.function(viewCertificateFn)),
```

The function:

1. Takes the caller's identity from the event, never from arguments.
2. Loads the `CertificateRequest`. Refuse unless `owner` matches the caller (`<sub>::<username>`), `status` is `released`, and `linkedRecordId` is set.
3. Loads the `ParishRecord` and its `fileURL`.
4. If `fileURL` matches `^certificateUploads/(baptismal|confirmation|first_communion|marriage|death)_\d+\.png$`: read the PNG from S3, draw the same watermark the frontend uses (see `shared/js/cert-watermark.js`: diagonal "SYSTEM GENERATED" tiles in rgba(138,48,64,0.30) with a pale outline, plus a footer band reading "SYSTEM GENERATED COPY — FOR VIEWING ONLY. Not valid as a certified copy without the parish seal and the signature of the parish priest." and "Viewed by <name> on <date> · Ref. <reference>"), write it to `certificateViews/<requestId>_<viewerSub>.png`, and return `{ success: true, data: { path, systemGenerated: true } }`.
5. Otherwise return `{ success: true, data: { path: fileURL, systemGenerated: false } }`.

Use `sharp` or similar for the drawing. The frontend will get a signed URL for `path` itself with `getUrl`.

### 2b. Storage rules

- `certificateViews/*`: the owner (the `sub` in the file name) can read; the function writes; admin and staff can read. Add an S3 lifecycle rule that deletes objects here after 1 day.
- `certificateUploads/*`: REMOVE read access for parishioners (owners), once the frontend is switched over. Keep read for admin and staff. Do this last in this part, and say so in your report, because it breaks the old frontend's "View Certificate" until the new frontend is live.

---

## Part 3: Enforce the sign-in email code on the server

Today `loginCode` emails and checks a 6-digit code, but the browser remembers "passed" in `sessionStorage`. Anyone with the password already holds a valid Cognito session and can skip the code by calling the API directly. Make the server enforce it.

Choose the smallest option that works with the current setup and explain your choice in the report:

- **Preferred:** use Cognito's built-in MFA (`multifactor` in `amplify/auth/resource.ts`; an authenticator app, or email MFA if your Cognito plan supports it) so tokens are only issued after the second step. Tell me exactly which frontend calls change (`signIn` / `confirmSignIn` steps in `shared/js/auth.js`).
- **Fallback:** keep `loginCode`, and after a successful `verify` stamp a short-lived marker (for example `TwoFactor.verifiedUntil`, now + 12 h) that every staff-facing Lambda and the staff-only mutations check when the account has `enabled: true`.

Whatever you pick, also make sure `loginCode`:

- allows at most 5 wrong codes per code, then requires a new one (`TwoFactor.attempts` exists);
- sends at most one code per 30 seconds per account (`TwoFactor.codeSentAt` exists) and answers `{ success: false, error: "Please wait a little before asking for another code." }` when it is too soon;
- compares codes in constant time and stores only the hash (it already has `codeHash`).

---

## Part 4: Donation goal ids

Goal progress is matched by the goal's NAME, so renaming a goal resets its total. Add an id link.

- `Donation`: add `goalId: a.string()` (optional).
- `submitDonation`: accept an optional `goalId`. When present, load that `DonationGoal`, refuse if it is missing or `active: false`, set `purpose` to the goal's current `name` (ignore the `purpose` sent by the browser), and store `goalId` on the `Donation`.
- `donationTotals`: keep returning an ARRAY of rows `{ purpose, total }` exactly as today (the frontend reads it as an array), and add one optional field to each row, `goalId`. Group by `goalId` when a donation has one, otherwise by `purpose`; a goal's row carries both its `purpose` (the goal's current name) and its `goalId`. Count only verified donations (or rows with no status), as today. Do NOT change the shape to an object.
- `submitDonation` must declare `goalId: a.string()` as an optional argument, in the same deploy that adds `Donation.goalId`. The frontend sends `goalId` only when `Donation.goalId` appears in `amplify_outputs.json`, so the two must ship together.
- Backfill: write a one-off script (do not run it) that sets `goalId` on existing donations whose `purpose` equals exactly one goal's `name`.

---

## Report when finished

For each part list what changed, what you tested, what you could not test, and any frontend change it needs. If Part 2's storage change or Part 3's MFA change would break the current frontend before it is updated, say so plainly and do not deploy it.
