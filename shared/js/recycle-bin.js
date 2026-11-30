/* ============================================
   SacraDigit — Recycle Bin (30-day archive for deleted records)

   When staff delete something, it is NOT gone straight away. A full copy
   goes into the ArchivedItem model first, and the record is removed from
   its page. For 30 days it can be put back from the Recycle Bin page
   (Sacradigit/recycle-bin.html, Sacraitech/itech-recycle-bin.html). After
   that it is removed for good — or sooner, if someone chooses "Delete
   permanently" in the bin.

   How it works without touching every page: installRecycleBin(client)
   (called from amplify-init.js) wraps `client.models.<Model>.delete` for
   the models in KIND below. Every existing delete button therefore
   archives automatically. To skip the archive for one call:

       client.models.Announcement.delete({ id }, { permanent: true })

   Safe by design:
     • If the copy can't be saved, NOTHING is deleted and the caller gets
       the usual `{ errors }` result.
     • If the delete fails after the copy was saved, the copy is removed again.
     • Parishioners are never affected — only signed-in staff roles archive,
       so a parishioner cancelling their own request still just cancels it.
     • Until the backend has the ArchivedItem model (BACKEND_CHANGES.md →
       "Recycle Bin"), archiveReady() is false and deletes behave as before.

   Files in storage: deleting a CloudFile keeps its S3 object while the row
   sits in the bin; the object is removed when the item is purged.
   ============================================ */

export const RETENTION_DAYS = 30;

/** Models whose deletes are archived, and what to call them in the bin. */
export const KIND = {
  ParishRecord: 'Parish record',
  CertificateRequest: 'Certificate request',
  Announcement: 'Announcement',
  DonationGoal: 'Fundraising goal',
  FacilityBooking: 'Facility booking',
  Blessing: 'Service booking',
  MassIntention: 'Mass intention',
  Mass: 'Mass',
  WeeklyMassSchedule: 'Weekly Mass schedule',
  SpecialSchedule: 'Special schedule',
  PrayerRequest: 'Prayer request',
  CloudFile: 'File',
  Role: 'Role note',
  CustomBadge: 'Badge',
  ContentCalendarEntry: 'Content calendar entry',
  PostTemplate: 'Post template',
  EventCoverageRequest: 'Event coverage request',
  ColumbarySection: 'Columbary wall',
  NicheReservation: 'Niche reservation',
  NichePayment: 'Niche payment',
};

/** The field that holds a storage path which should be removed when the item is purged. */
const FILE_FIELD = { CloudFile: 'url' };

const STAFF_ROLES = { admin: 'Head Admin', staff: 'Secretary', media: 'Media Team', itech: 'IT Team' };

let binClient = null;

/** The signed-in staff member from auth.js's cache, or null (parishioner / signed out). */
function signedInStaff() {
  try {
    const user = JSON.parse(localStorage.getItem('sacradigit_user'));
    return user && STAFF_ROLES[user.role] ? user : null;
  } catch { return null; }
}

/** True once the backend has the ArchivedItem model. */
export const archiveReady = () => !!binClient?.models?.ArchivedItem;

/** Would a delete of this model, by the current person, go to the bin? (Pages use it to word their confirm text.) */
export const isArchiving = (model) => archiveReady() && model in KIND && !!signedInStaff();

/**
 * The sentence a delete confirmation should end with. It only promises a restore when the
 * Recycle Bin is really on, so the wording is never ahead of what the system does.
 */
export const binNote = (model, otherwise = 'This can’t be undone.') => (isArchiving(model)
  ? `It moves to the Recycle Bin and is removed for good after ${RETENTION_DAYS} days. You can restore it until then.`
  : otherwise);

/* The activity log asks this to word its entry ("… moved to the Recycle Bin"). */
const justArchived = new Set();
export const takeArchivedFlag = (model, id) => justArchived.delete(`${model}:${id}`);

const isExternalUrl = (u) => /^https?:\/\//i.test(String(u || ''));
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

/** A short name for a record: its title, name or who it is for. */
export function labelOf(model, row = {}) {
  const name = row.title || row.name || row.fullName || row.eventName || row.requesterName || row.donor
    || row.role || row.ownerName || row.certificateType || row.nicheCode
    || (row.date ? `${row.date}${row.time ? ' ' + row.time : ''}` : '') || row.dayOfWeek || row.id || '';
  return `${KIND[model] || model} — ${name}`.slice(0, 240);
}

const listFailed = (res) => (res?.errors?.length ? new Error(res.errors.map((e) => e.message).join('; ')) : null);

/** Everything in the bin, newest deletion first. */
export async function listArchived() {
  const items = [];
  let nextToken;
  do {
    const res = await binClient.models.ArchivedItem.list({ limit: 1000, nextToken });
    const err = listFailed(res); if (err) throw err;
    items.push(...res.data);
    nextToken = res.nextToken;
  } while (nextToken);
  return items.sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
}

/** Whole days left before the item is removed for good (never below 0). */
export function daysLeft(item, now = new Date()) {
  const end = new Date(item.purgeAfter || 0).getTime();
  return Math.max(0, Math.ceil((end - now.getTime()) / 86400000));
}

export const isExpired = (item, now = new Date()) => new Date(item.purgeAfter || 0).getTime() <= now.getTime();

/** The saved record's fields (an object), or {} if the copy is unreadable. */
export function snapshotOf(item) {
  try { const v = typeof item.snapshot === 'string' ? JSON.parse(item.snapshot) : item.snapshot; return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

async function log(action, detail, audit) {
  try { (await import('./activity-log.js')).logActivity(action, detail, audit); } catch { /* the log must never block the action */ }
}

/** Saves a copy of `row` in the bin. Resolves the new ArchivedItem; throws if it can't be saved. */
async function archiveRow(model, row) {
  const user = signedInStaff();
  const now = new Date();
  const field = FILE_FIELD[model];
  const path = field && row[field] && !isExternalUrl(row[field]) ? row[field] : undefined;
  const res = await binClient.models.ArchivedItem.create({
    sourceModel: model,
    sourceId: row.id,
    label: labelOf(model, row),
    snapshot: JSON.stringify(row),
    filePath: path,
    deletedBy: `${user?.name || user?.email || 'Staff'} · ${STAFF_ROLES[user?.role] || 'Staff'}`,
    deletedAt: now.toISOString(),
    purgeAfter: addDays(now, RETENTION_DAYS).toISOString(),
  });
  const err = listFailed(res); if (err) throw err;
  return res.data;
}

/**
 * Wraps delete on every archivable model. Call once, after installActivityLog, from amplify-init.js.
 */
export function installRecycleBin(client) {
  binClient = client;
  const page = globalThis.location?.pathname || '';
  if (/seed-mock/.test(page)) return; // dev seed pages clean up their own fake rows for real

  for (const model of Object.keys(KIND)) {
    const api = client.models?.[model];
    if (!api || typeof api.delete !== 'function') continue;
    const inner = api.delete.bind(api);
    api.delete = async (input, options) => {
      const { permanent, ...rest } = options || {};
      const passOn = Object.keys(rest).length ? rest : undefined;
      if (permanent || !input?.id || !isArchiving(model)) return inner(input, passOn);

      let row;
      try { row = (await api.get({ id: input.id }))?.data; } catch { row = null; }
      if (!row) return inner(input, passOn); // nothing to copy (already gone, or unreadable): behave as before

      let saved;
      try { saved = await archiveRow(model, row); } catch (err) {
        console.error('Recycle Bin: could not save a copy, so nothing was deleted:', err);
        return { data: null, errors: [{ message: 'Couldn’t move it to the Recycle Bin, so nothing was deleted. Please try again.' }] };
      }

      justArchived.add(`${model}:${input.id}`);
      let result;
      try { result = await inner(input, passOn); } catch (err) { result = { data: null, errors: [{ message: err?.message || 'Couldn’t delete it.' }] }; }
      justArchived.delete(`${model}:${input.id}`); // the activity log has read it by now
      if (result?.errors?.length) {
        await binClient.models.ArchivedItem.delete({ id: saved.id }).catch(() => {}); // the record is still there; drop the copy
      }
      return result;
    };
  }

  // Housekeeping: once a day per browser, a signed-in staff member empties what has expired.
  // (A scheduled backend job does this properly — see BACKEND_CHANGES.md.) Media can't read the bin, so not them.
  if (['admin', 'staff', 'itech'].includes(signedInStaff()?.role) && archiveReady()) setTimeout(() => purgeExpiredOncePerDay().catch((e) => console.warn('Recycle Bin clean-up skipped:', e)), 6000);
}

/** Puts an archived record back (same id, so links to it keep working) and removes it from the bin. */
export async function restoreItem(item) {
  const api = binClient.models[item.sourceModel];
  if (!api) throw new Error(`“${KIND[item.sourceModel] || item.sourceModel}” can’t be restored here.`);
  const row = snapshotOf(item);
  const id = row.id || item.sourceId;
  let alreadyBack = false;
  try { alreadyBack = !!(await api.get({ id }))?.data; } catch { /* treat as not there */ }
  let ownerLost = false;
  if (!alreadyBack) {
    // eslint-disable-next-line no-unused-vars
    const { createdAt, updatedAt, __typename, ...rest } = row;
    const fields = Object.fromEntries(Object.entries({ ...rest, id }).filter(([, v]) => v !== null && v !== undefined));
    let res = await api.create(fields);
    if (res?.errors?.length && 'owner' in fields) {
      // A parishioner-owned row can refuse a copied owner; bring it back for the office anyway.
      const { owner, ...withoutOwner } = fields; // eslint-disable-line no-unused-vars
      res = await api.create(withoutOwner);
      ownerLost = !res?.errors?.length;
    }
    const err = listFailed(res); if (err) throw err;
  }
  const del = await binClient.models.ArchivedItem.delete({ id: item.id });
  const err = listFailed(del); if (err) throw err;
  log('Restore', `${item.label} — taken out of the Recycle Bin`, { targetType: item.sourceModel, targetId: id });
  return { alreadyBack, ownerLost };
}

/** Is `path` still used by an archive record? (A file shared with a scan shouldn't be deleted from storage.) */
async function pathStillUsed(path) {
  let nextToken;
  do {
    const res = await binClient.models.ParishRecord.list({ filter: { fileURL: { eq: path } }, limit: 1000, nextToken });
    if (res?.errors?.length) return true; // can't tell: keep the file
    if (res.data?.length) return true;
    nextToken = res.nextToken;
  } while (nextToken);
  return false;
}

/** Removes an item from the bin for good (and its storage file, unless a record still links to it). */
export async function purgeItem(item, { why = 'deleted permanently' } = {}) {
  if (item.filePath) {
    try {
      if (!(await pathStillUsed(item.filePath))) {
        const { remove } = await import('aws-amplify/storage');
        await remove({ path: item.filePath });
      }
    } catch (err) { console.warn('Recycle Bin: storage file not removed (it may already be gone):', err); }
  }
  const res = await binClient.models.ArchivedItem.delete({ id: item.id });
  const err = listFailed(res); if (err) throw err;
  log('Delete', `${item.label} — ${why}`, { targetType: item.sourceModel, targetId: item.sourceId });
}

/** Purges everything past its 30 days. Resolves how many were removed. */
export async function purgeExpired() {
  if (!archiveReady()) return 0;
  const gone = (await listArchived()).filter((i) => isExpired(i));
  let n = 0;
  for (const item of gone) {
    try { await purgeItem(item, { why: `removed automatically after ${RETENTION_DAYS} days` }); n += 1; } catch (err) { console.warn('Recycle Bin: could not purge', item.id, err); }
  }
  return n;
}

const PURGE_KEY = 'sd_bin_purged_on';
async function purgeExpiredOncePerDay() {
  const today = new Date().toDateString();
  try { if (localStorage.getItem(PURGE_KEY) === today) return; } catch { /* storage blocked: just run */ }
  await purgeExpired();
  try { localStorage.setItem(PURGE_KEY, today); } catch { /* storage blocked */ }
}
