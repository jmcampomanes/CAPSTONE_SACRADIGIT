/* ============================================
   SacraDigit — Recycle Bin (30-day archive)
   installRecycleBin(client) — called once from
   amplify-init.js — wraps every model's delete so a
   STAFF member's delete first saves a full copy in
   ArchivedItem, and only then deletes the original.
   If the copy can't be saved, the delete does NOT happen.

   The backend (purge-archive, daily) removes items
   after 30 days, and removes a CloudFile's S3 object
   then. So the file must NOT be removed from S3 at
   delete time: restoring needs it.

   restoreArchivedItem(client, item) puts the row back
   with its old id, then removes the bin entry.

   Never archived: PaymentRecord, AccessLog, ParishSettings,
   Donation, TwoFactor, ConsentRecord (and the bin itself).
   A parishioner cancelling their own request is not
   archived. Does nothing until ArchivedItem is in
   amplify_outputs.json, so it can ship before the backend.
   ============================================ */

import outputs from '../../amplify_outputs.json';

const STAFF_ROLES = { admin: 'Head Admin', staff: 'Secretary', media: 'Media Team', itech: 'IT Team' };
const NEVER = new Set(['ArchivedItem', 'PaymentRecord', 'AccessLog', 'ParishSettings', 'Donation', 'TwoFactor', 'ConsentRecord']);
const RETENTION_DAYS = 30;
const MAX_BYTES = 350 * 1024; // DynamoDB items stop at 400 KB

const HAS_BIN = !!outputs.data?.model_introspection?.models?.ArchivedItem;
/** True once the backend has the Recycle Bin: pages then leave S3 files for the purge to remove. */
export const binReady = HAS_BIN;

function signedInStaff() {
  try {
    const user = JSON.parse(localStorage.getItem('sacradigit_user'));
    return user && STAFF_ROLES[user.role] ? user : null;
  } catch { return null; }
}

function labelOf(model, r = {}) {
  const name = r.title || r.name || r.fullName || r.eventName || r.label || r.requesterName
    || r.donor || r.role || r.certificateType || (r.date ? `${r.date}${r.time ? ' ' + r.time : ''}` : '') || r.dayOfWeek || '';
  return `${model.replace(/([a-z])([A-Z])/g, '$1 $2')}${name ? ` — ${name}` : ''}`.slice(0, 200);
}

export function installRecycleBin(client) {
  if (!HAS_BIN) return;
  const page = globalThis.location?.pathname || '';
  if (/seed-mock/.test(page)) return; // dev seed pages
  for (const [model, api] of Object.entries(client.models || {})) {
    if (NEVER.has(model) || !api || typeof api.delete !== 'function') continue;
    const original = api.delete.bind(api);
    api.delete = async (input, options) => {
      const user = signedInStaff();
      if (!user || !input?.id) return original(input, options); // parishioner cancelling their own request, etc.

      const { data: row, errors: readErrors } = await api.get({ id: input.id }).catch((e) => ({ errors: [e] }));
      if (readErrors?.length) return { data: null, errors: [{ message: 'Could not save a copy first, so nothing was deleted. Please try again.' }] };
      if (!row) return original(input, options); // already gone

      const snapshot = JSON.stringify(row);
      if (snapshot.length > MAX_BYTES) {
        return { data: null, errors: [{ message: 'This item is too large for the Recycle Bin, so it was not deleted. Please ask IT.' }] };
      }
      const now = new Date();
      const saved = await client.models.ArchivedItem.create({
        sourceModel: model,
        sourceId: row.id,
        label: labelOf(model, row),
        snapshot,
        filePath: model === 'CloudFile' && row.url && !/^https?:\/\//i.test(row.url) ? row.url : undefined,
        deletedBy: `${user.name || user.email || 'Staff'} · ${STAFF_ROLES[user.role]}`,
        deletedAt: now.toISOString(),
        purgeAfter: new Date(now.getTime() + RETENTION_DAYS * 864e5).toISOString(),
      }).catch((e) => ({ errors: [e] }));
      if (saved.errors?.length || !saved.data) {
        console.error('Recycle Bin: could not save a copy', saved.errors);
        return { data: null, errors: [{ message: 'Could not save a copy first, so nothing was deleted. Please try again.' }] };
      }

      const result = await original(input, options);
      if (result?.errors?.length) {
        // The delete failed, so there is nothing to restore: drop the copy.
        client.models.ArchivedItem.delete({ id: saved.data.id }).catch(() => {});
      }
      return result;
    };
  }
}

/** Puts an archived row back with its old id, then removes the bin entry. Throws on failure. */
export async function restoreArchivedItem(client, item) {
  const api = client.models[item.sourceModel];
  if (!api) throw new Error(`Can't restore a ${item.sourceModel} from here.`);
  let row = item.snapshot;
  while (typeof row === 'string') row = JSON.parse(row);
  // Server-managed fields are re-created by the backend.
  const { createdAt, updatedAt, ...fields } = row; // eslint-disable-line no-unused-vars
  const res = await api.create(fields);
  if (res.errors?.length) throw new Error(res.errors.map((e) => e.message).join('; '));
  await client.models.ArchivedItem.delete({ id: item.id });
  return res.data;
}
