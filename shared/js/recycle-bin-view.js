/* ============================================
   SacraDigit — Recycle Bin page (shared by the Admin and ITech portals)

   Lists everything staff deleted in the last 30 days, with how many days
   each one has left. Per item:
     • Restore             puts it back exactly where it was (permission "edit")
     • Delete permanently  removes it now, no waiting (permission "delete")
   "Empty Recycle Bin" does the second for everything.

   The page markup is in Sacradigit/recycle-bin.html and
   Sacraitech/itech-recycle-bin.html; both call mountRecycleBin() with the
   dialog and toast helpers of their own portal. The rules for archiving,
   restoring and purging live in recycle-bin.js.
   ============================================ */

import { client } from './amplify-init.js';
import { currentUser } from './auth.js';
import { can } from './permissions.js';
import { KIND, RETENTION_DAYS, archiveReady, daysLeft, isExpired, snapshotOf, restoreItem, purgeItem, purgeExpired } from './recycle-bin.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PAGE_SIZE = 20;
// Fields that say nothing useful to a person looking at a deleted record.
const HIDDEN = new Set(['id', 'owner', 'createdAt', 'updatedAt', '__typename', 'details', 'snapshot', 'media']);

const FIELD_LABELS = {
  fullName: 'Name', dateOfEvent: 'Date of event', requesterName: 'Requester', certificateType: 'Certificate', fileURL: 'Scanned file',
  targetAmount: 'Target', facilityName: 'Facility', startTime: 'Starts', endTime: 'Ends', massDate: 'Mass date', massTime: 'Mass time',
};
const fieldLabel = (k) => FIELD_LABELS[k] || k.replace(/([A-Z])/g, ' $1').replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** A few readable facts about a saved record, so someone can tell similar items apart. */
function factsOf(item) {
  const row = snapshotOf(item);
  return Object.entries(row)
    .filter(([k, v]) => !HIDDEN.has(k) && v !== null && v !== undefined && v !== '' && typeof v !== 'object')
    .slice(0, 8)
    .map(([k, v]) => `<li><b>${esc(fieldLabel(k))}:</b> ${esc(String(v).length > 140 ? `${String(v).slice(0, 140)}…` : v)}</li>`)
    .join('');
}

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');

/**
 * @param {object} o
 * @param {(opts) => Promise<any>} o.dialog  the portal's openDialog (confirm / typed confirm)
 * @param {(msg: string, isError?: boolean) => void} o.toast
 */
export function mountRecycleBin({ dialog, toast }) {
  const user = currentUser();
  const mayRestore = can(user, 'recycleBin', 'edit');
  const mayDelete = can(user, 'recycleBin', 'delete');

  $('rb-days').textContent = RETENTION_DAYS;

  if (!archiveReady()) {
    $('rb-notready').classList.remove('hidden');
    $('rb-panel').classList.add('hidden');
    return;
  }

  let items = [];
  let page = 1;
  let typesKey = null;
  const busy = new Set();

  const filtered = () => {
    const q = $('rb-search').value.trim().toLowerCase();
    const type = $('rb-type').value;
    return items.filter((i) => (!type || i.sourceModel === type)
      && (!q || `${i.label} ${i.deletedBy}`.toLowerCase().includes(q)));
  };

  function render() {
    const list = filtered();
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    page = Math.min(page, pages);
    const slice = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    $('rb-summary').textContent = items.length
      ? `${items.length} deleted item${items.length === 1 ? '' : 's'} waiting. Each is removed for good ${RETENTION_DAYS} days after it was deleted.`
      : `Nothing here. When someone deletes a record, it waits here for ${RETENTION_DAYS} days first.`;
    $('rb-empty-all').classList.toggle('hidden', !(mayDelete && items.length));

    // The type filter only lists kinds that are really in the bin.
    // (Rebuilt only when the kinds change, so the open dropdown keeps keyboard focus.)
    const present = [...new Set(items.map((i) => i.sourceModel))].sort((a, b) => (KIND[a] || a).localeCompare(KIND[b] || b));
    const key = present.join('|');
    if (key !== typesKey) {
      const chosen = $('rb-type').value;
      $('rb-type').innerHTML = `<option value="">All types</option>${present.map((m) => `<option value="${esc(m)}">${esc(KIND[m] || m)}</option>`).join('')}`;
      $('rb-type').value = present.includes(chosen) ? chosen : '';
      typesKey = key;
    }

    $('rb-rows').innerHTML = slice.length ? slice.map((i) => {
      const left = daysLeft(i);
      const facts = factsOf(i);
      return `
        <tr data-id="${esc(i.id)}">
          <td>
            <p class="rb-name">${esc(i.label)}</p>
            ${facts ? `<details class="rb-more"><summary>What was saved</summary><ul>${facts}</ul></details>` : ''}
          </td>
          <td>${esc(KIND[i.sourceModel] || i.sourceModel)}</td>
          <td>${esc(i.deletedBy || '—')}<br><span class="rb-sub">${esc(when(i.deletedAt))}</span></td>
          <td><span class="rb-days${left <= 3 ? ' rb-days-low' : ''}">${left === 0 ? 'Removed today' : `${left} day${left === 1 ? '' : 's'} left`}</span></td>
          <td class="rb-actions">
            ${mayRestore ? `<button type="button" class="btn-filter btn-sm" data-restore="${esc(i.id)}"${busy.has(i.id) ? ' disabled' : ''}>Restore</button>` : ''}
            ${mayDelete ? `<button type="button" class="btn-filter btn-sm rb-danger" data-purge="${esc(i.id)}"${busy.has(i.id) ? ' disabled' : ''}>Delete permanently</button>` : ''}
          </td>
        </tr>`;
    }).join('') : `<tr><td colspan="5" class="empty-state">${items.length ? 'No deleted items match.' : 'The Recycle Bin is empty.'}</td></tr>`;

    $('rb-count').textContent = `${list.length} item${list.length === 1 ? '' : 's'}`;
    $('rb-page').textContent = `Page ${page} of ${pages}`;
    $('rb-prev').disabled = page <= 1;
    $('rb-next').disabled = page >= pages;
  }

  ['rb-search', 'rb-type'].forEach((id) => $(id).addEventListener(id === 'rb-search' ? 'input' : 'change', () => { page = 1; render(); }));
  $('rb-prev').addEventListener('click', () => { page -= 1; render(); });
  $('rb-next').addEventListener('click', () => { page += 1; render(); });

  $('rb-rows').addEventListener('click', async (e) => {
    const restoreId = e.target.closest('[data-restore]')?.dataset.restore;
    const purgeId = e.target.closest('[data-purge]')?.dataset.purge;
    const item = items.find((i) => i.id === (restoreId || purgeId));
    if (!item || busy.has(item.id)) return;

    if (restoreId) {
      const ok = await dialog({
        title: `Restore “${item.label}”?`,
        message: 'It goes back where it was, with everything it had when it was deleted.',
        confirmLabel: 'Restore',
        tone: 'approve',
      });
      if (!ok) return;
      busy.add(item.id); render();
      try {
        const { alreadyBack, ownerLost } = await restoreItem(item);
        toast(alreadyBack ? 'It was already back, so the saved copy was cleared.'
          : ownerLost ? 'Restored. It could not be linked to the original parishioner’s account, so only the office sees it.'
            : 'Restored.');
      } catch (err) {
        console.error('Failed to restore:', err);
        toast(err.message || 'Couldn’t restore it.', true);
      } finally { busy.delete(item.id); render(); }
      return;
    }

    const ok = await dialog({
      title: `Delete “${item.label}” permanently?`,
      message: 'It is removed right now instead of waiting out its 30 days. This can’t be undone.',
      confirmLabel: 'Delete permanently',
      tone: 'danger',
    });
    if (!ok) return;
    busy.add(item.id); render();
    try { await purgeItem(item); toast('Deleted permanently.'); } catch (err) {
      console.error('Failed to delete permanently:', err);
      toast(err.message || 'Couldn’t delete it.', true);
    } finally { busy.delete(item.id); render(); }
  });

  $('rb-empty-all').addEventListener('click', async () => {
    const all = items.slice();
    if (!all.length) return;
    const ok = await dialog({
      title: `Empty the Recycle Bin (${all.length} item${all.length === 1 ? '' : 's'})?`,
      message: 'Everything in it is removed right now and can’t be brought back.',
      typeToConfirm: 'EMPTY',
      confirmLabel: 'Empty Recycle Bin',
      tone: 'danger',
    });
    if (!ok) return;
    $('rb-empty-all').disabled = true;
    let done = 0;
    for (const item of all) {
      try { await purgeItem(item, { why: 'deleted permanently (Recycle Bin emptied)' }); done += 1; } catch (err) { console.error('Failed to purge', item.id, err); }
    }
    $('rb-empty-all').disabled = false;
    toast(done === all.length ? 'Recycle Bin emptied.' : `${done} of ${all.length} removed. The rest couldn’t be deleted — please try again.`, done !== all.length);
  });

  // Live list. Anything already past its 30 days is hidden at once and cleaned up behind the scenes.
  client.models.ArchivedItem.observeQuery().subscribe({
    next: ({ items: rows }) => {
      items = rows.filter((i) => !isExpired(i)).sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
      render();
    },
    error: (err) => {
      console.error('Failed to load the Recycle Bin:', err);
      $('rb-rows').innerHTML = '<tr><td colspan="5" class="empty-state">Couldn’t load the Recycle Bin. Check the connection and refresh.</td></tr>';
    },
  });
  purgeExpired().catch((err) => console.warn('Recycle Bin clean-up skipped:', err));
}
