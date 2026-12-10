# SacraDigit backend prompt: priest choice, Wake Mass, attendance by age

Paste this whole file into Claude Code in the repository that holds `amplify/`. The frontend (this repository) is already written against it. Do not rename any model, field, mutation or query below: the frontend checks for these exact names.

Read `amplify/data/resource.ts` and `amplify/functions/` first. Match how `createServiceRequest`, `changeMyRequest`, `takenSlots` and `checkIn` are built. Everything here is additive: keep every existing field, make every new field optional.

## Rules for this work

- Work on a new branch. Do not deploy to production and do not delete or rewrite any data unless the user says so.
- Run the type check and `npx ampx sandbox` validation. Report anything you could not test.
- Every part below is optional for the frontend. If a part is not deployed, that feature quietly stays off (no priest on the booked-slot rows, no "did you bring family?" box). Nothing breaks.

---

## 1. Priest choice on service requests

The booking form now saves the chosen priest inside the request's `details` JSON under the key `Assigned Priest` (the same key the office already writes on the Schedule Offers page and that Statistics reads). An empty or missing value means "any available priest, the office assigns one". No new model or field is needed, because `Blessing.details` is JSON and the list of priests lives in `ParishSettings.settings.priests` (an array of names; the Head Admin edits it on Parish Rules & Fees).

### 1a. `takenSlots`

For `kind: 'blessing'`, return one more field on every row: `priest` = `details['Assigned Priest']` or `""`. The frontend reads `row.priest` to grey out a priest who is already booked at that date and time. Leave `kind: 'facility'` unchanged. The row still has no names or other personal details.

### 1b. `createServiceRequest`

- Accept `details['Assigned Priest']`. If it is not empty:
  - It must match (ignoring case) a name in `ParishSettings.settings.priests`, merged over the default `['Parish Priest', 'Associate Priest', 'Assistant Priest']`. Otherwise refuse with "That priest isn't on the parish list. Please choose again."
  - Refuse when that priest already has a `Blessing` at the same `date` and `time` with a status that holds a slot (`pending`, `scheduled`, `temporary-approval`, `payment-submitted`) and a different `type`. Same-type rows are allowed, because a group Baptism or Confirmation is one event with one priest. Message: "That priest was just booked at this time. Please choose another."
- Ignore `Assigned Priest` for a public Baptism (`details['Public Baptism Date Id']`): the office assigns the priest.
- New service `type: 'Wake Mass'` (Mass said where the deceased lies in state). Treat it like a blessing that needs approval: always save `status: 'pending'`. Slots: every day, `10:00 AM`, `03:00 PM`, `07:00 PM`, capacity 3 per slot, lead 1 day, window 14 days. Its place is `details['Wake Address']`. There is no distance limit for it (unlike House Blessing and Business Dedication), so do not apply `blessingMaxKm` to it.
- **The priest's own offering.** When the priest goes outside the parish (`House Blessing`, `Business Dedication`, `Wake Mass`, `Anointing of the Sick`) it is a separate amount from the fee for the event. The frontend sends it as `details['Priest Offering']`. Do not trust it: set it yourself to `fees.priestOffsite` for those four types and remove it for every other type.
- New fees in `ParishSettings.settings.fees`, merged over defaults like the others: `wakeMass` (default 1000, the parish fee for a Wake Mass) and `priestOffsite` (default 500, the priest's offering for an off-site visit; 0 turns it off).
- The existing blessing minimum still checks `details['Offered Amount']`. The frontend sends the offering for the blessing itself there, with the priest's offering and the distance fee already taken out, so keep the check exactly as it is.
- For a Wake Mass paid with the request, refuse a `PaymentRecord` amount below `fees.wakeMass + fees.priestOffsite` plus any distance fee, the same way the other fixed-fee services are checked.

### 1c. `changeMyRequest` (reschedule)

When the new `date` and `time` find the chosen priest already booked (same rule as 1b), clear `details['Assigned Priest']` instead of refusing, so the office assigns another priest. Return the updated row as usual.

### 1d. `ParishSettings`

No schema change. The `settings` JSON gains `priests: string[]` and the two fees above. Do not reject unknown keys.

---

## 2. Attendance by age at Mass check-in

A QR check-in counts one person. Children and many older parishioners have no phone, so two things add them:

1. After checking in, the parishioner may say how many children, teens and other adults came with them.
2. An usher or the Secretary can add a headcount at the door for people without a phone.

Age groups, everywhere: `kids` = 12 and under, `teens` = 13 to 17, `adults` = 18 and over.

### 2a. `MassCheckIn` new fields

```ts
companions: a.json(),      // { kids: number, teens: number, adults: number } who came with the person
selfAgeGroup: a.string(),  // 'kids' | 'teens' | 'adults', worked out by the checkIn mutation
```

Make any existing required field the headcount rows do not have optional (for example `checkedInAt`: default it to now). Only the headcount rows in 2d need this.

### 2b. `checkIn` mutation

- Set `selfAgeGroup` from `ParishionerPreference.birthdate` of the caller's profile, measured on the Mass date. No birthdate means leave it empty (the frontend counts that as an adult).
- Return the full `MassCheckIn` row inside the existing result, including `id` and `companions`, because the frontend needs `checkIn.id` to save the family count. Keep `{ ok, already, reason, checkIn }`.

### 2c. New mutation `setCheckInCompanions({ checkInId: ID!, companions: AWSJSON! })`

- `allow.authenticated()`, returns `a.json()`: `{ "ok": true }` or `{ "ok": false, "message": "<a sentence>" }`.
- The caller must own the row. Refuse a row whose `parishionerKey` starts with `headcount:`.
- Allowed until 3 hours after the session's `closesAt`.
- Clamp each of `kids`, `teens`, `adults` to a whole number from 0 to 30. Ignore any other key.
- Save the clean object in `companions` and return `{ ok: true }`. Calling it again replaces the counts, so a parishioner can correct a mistake.

### 2d. Headcount rows for staff

Let `admin` and `staff` create `MassCheckIn` rows (today only the `checkIn` mutation creates them). The frontend writes one row per press of "Add" on the Mass check-in screen:

```
sessionId, massDate, massTime, title        copied from the open session
parishionerKey   "headcount:<sessionId>:<timestamp>"
parishionerName  "Headcount added by <staff name>"
companions       { kids, teens, adults }
```

- Only allow the create when `parishionerKey` starts with `headcount:`, the session is open (`status: 'open'`, now before `closesAt`), and `companions` is valid as in 2c.
- Staff may read all `MassCheckIn` rows (they already do for the Attendance page) and delete a headcount row they added by mistake.
- A headcount row is never a parishioner. Any badge, streak or "checked in at least once" calculation that runs on the server must skip rows whose `parishionerKey` starts with `headcount:`.

---

## 3. Prayer Wall bad words (hardening, do after the rest)

The frontend already replaces rude words (English and Filipino) with asterisks before saving and again when showing, using `shared/js/profanity.js`. That protects the normal path only; someone can still write to the model directly. Hardening:

- Replace direct `PrayerRequest.create` for parishioners with `submitPrayerRequest({ body, anonymous })`, `allow.authenticated()`, returning `{ success, data }` like the other mutations. Take `authorName` and `authorKey` from the caller, force `status: 'pending'`, trim to 500 characters, and replace every word from the list below with asterisks of the same length (case-insensitive, whole words only, so "class" is never touched; also treat repeated letters and look-alike symbols such as `sh!t` or `fuuuck` as the word).
- The word list is the `WORDS` array at the top of `shared/js/profanity.js` in the frontend repository. Copy it as is.
- Then remove `create` for parishioners from `PrayerRequest`, in the same two-stage way as `BACKEND_CHANGES.md` (add first, remove after the frontend is live). Only do the removal once the user confirms.

---

## What the user must do after you finish

1. Copy the new `amplify_outputs.json` into the frontend repository and publish it.
2. In Parish Rules & Fees (Head Admin), rename the three starter priests to the real ones and check the two new fees.
3. Report to the user what you could not test.
