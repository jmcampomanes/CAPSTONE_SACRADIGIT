/* ============================================
   Admin portal — Recycle Bin
   Items staff deleted in the last 30 days (ArchivedItem,
   written by shared/js/recycle-bin.js). Restore puts a
   row back with its old id. The backend removes items
   for good after 30 days (purge-archive).
   ============================================ */

import { client } from '../../shared/js/amplify-init.js';
import { restoreArchivedItem } from '../../shared/js/recycle-bin.js';
import { confirmDialog, showToast } from './admin-ui.js';
import { logActivity } from '../../shared/js/activity-log.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const formatDateTime = (iso) => new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });

const $ = (id) => document.getElementById(id);
let items = [];

const typeOf = (i) => i.sourceModel.replace(/([a-z])([A-Z])/g, '$1 $2');
const daysLeft = (i) => Math.max(0, Math.ceil((Date.parse(i.purgeAfter) - Date.now()) / 864e5));

function filtered() {
  const q = $('bin-search').value.trim().toLowerCase();
  const type = $('bin-type').value;
  return items.filter(i => (!type || i.sourceModel === type)
    && (!q || `${i.label} ${i.deletedBy || ''}`.toLowerCase().includes(q)));
}

function render() {
  const rows = filtered();
  $('bin-tbody').innerHTML = rows.length === 0
    ? `<tr><td colspan="6" class="empty-state">${items.length ? 'Nothing matches these filters.' : 'The Recycle Bin is empty.'}</td></tr>`
    : rows.map(i => {
      const left = daysLeft(i);
      return `<tr>
        <td class="font-medium text-gray-900 wrap">${escapeHtml(i.label)}</td>
        <td class="text-gray-600">${escapeHtml(typeOf(i))}</td>
        <td class="text-gray-600">${escapeHtml(i.deletedBy || '—')}</td>
        <td class="text-gray-500">${escapeHtml(formatDateTime(i.deletedAt))}</td>
        <td class="text-gray-500">${left} day${left === 1 ? '' : 's'}</td>
        <td><button type="button" class="btn-teal btn-sm" data-restore="${escapeHtml(i.id)}">Restore</button></td>
      </tr>`;
    }).join('');
  $('bin-count').textContent = rows.length === items.length ? `${items.length} item${items.length === 1 ? '' : 's'}` : `${rows.length} of ${items.length} items`;
}

function refreshTypes() {
  const select = $('bin-type');
  const current = select.value;
  const types = [...new Set(items.map(i => i.sourceModel))].sort();
  select.innerHTML = '<option value="">All types</option>' + types.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t.replace(/([a-z])([A-Z])/g, '$1 $2'))}</option>`).join('');
  if (types.includes(current)) select.value = current;
}

if (!client.models.ArchivedItem) {
  $('bin-tbody').innerHTML = '<tr><td colspan="6" class="empty-state">The Recycle Bin isn’t set up on the server yet.</td></tr>';
} else {
  client.models.ArchivedItem.observeQuery().subscribe({
    next: ({ items: rows }) => {
      items = rows.slice().sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
      refreshTypes();
      render();
    },
    error: (err) => {
      console.error('Failed to load the Recycle Bin:', err);
      $('bin-tbody').innerHTML = '<tr><td colspan="6" class="empty-state">Couldn’t load the Recycle Bin.</td></tr>';
    },
  });
}

['bin-search', 'bin-type'].forEach(id => $(id).addEventListener('input', render));
$('bin-clear').addEventListener('click', () => { $('bin-search').value = ''; $('bin-type').value = ''; render(); });

$('bin-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-restore]');
  if (!btn) return;
  const item = items.find(i => i.id === btn.dataset.restore);
  if (!item) return;
  if (!(await confirmDialog({ title: `Restore “${item.label}”?`, message: 'It goes back where it was, with the same details.', confirmLabel: 'Restore' }))) return;
  btn.disabled = true;
  try {
    await restoreArchivedItem(client, item);
    logActivity('Restore', item.label, { targetType: item.sourceModel, targetId: item.sourceId });
    showToast(`Restored “${item.label}”.`);
  } catch (err) {
    console.error('Restore failed:', err);
    showToast(/conditional|already exists/i.test(String(err.message)) ? 'That item already exists again, so it wasn’t restored.' : (err.message || 'Couldn’t restore that item.'), true);
    btn.disabled = false;
  }
});
