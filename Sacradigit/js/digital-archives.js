/* ============================================
   SacraDigit Admin — Digital Archives Scripts (AWS Amplify)
   Backed by the ParishRecord model.
   ============================================ */

import { client } from '../../shared/js/amplify-init.js';
import { binNote, isArchiving } from '../../shared/js/recycle-bin.js';
import { currentUserName, isHeadAdmin } from '../../shared/js/auth.js';
import { logActivity } from '../../shared/js/activity-log.js';
import { readNameFields, setNameFields, nameFieldsFilled, formatFullName } from '../../shared/js/name-utils.js';
import { uploadData, getUrl } from 'aws-amplify/storage';
import { initScanScreen, SCAN_SUFFIX } from './scanner/scan-screen.js';
import { confirmNotDuplicate, duplicateIds, parentsByRecord } from './record-duplicates.js';
import { showToast, confirmDialog } from './admin-ui.js';

document.addEventListener('DOMContentLoaded', () => {

  let records = []; // kept in sync via observeQuery, each has .id
  let loaded = false; // false until the first data arrives
  let linkedParents = new Map(); // record id -> parents named on its released certificate

  // Records plus their parents, for the duplicate check to tell namesakes apart.
  const recordsWithParents = () => records.map(r => ({ ...r, parents: linkedParents.get(r.id) }));

  const tbody         = document.getElementById('records-tbody');
  const emptyState     = document.getElementById('empty-state');
  const resultsCount   = document.getElementById('results-count');
  const searchInput    = document.getElementById('search-input');
  const typeFilter      = document.getElementById('type-filter');
  const dateFilter      = document.getElementById('date-filter');
  const dateBasis       = document.getElementById('date-basis');
  const selectAll       = document.getElementById('select-all');
  const bulkBar         = document.getElementById('bulk-bar');
  const bulkCount       = document.getElementById('bulk-count');
  const bulkDeleteBtn   = document.getElementById('bulk-delete');

  // Ticked rows for batch delete (record ids). Head Admin only — the
  // checkboxes are .head-admin-only, and the backend lets only admin delete.
  const selected = new Set();
  let visibleIds = []; // ids of the rows currently shown, for "select all"

  // Schema stores status as lowercase enum values; UI shows Title Case
  const statusLabel = { digitized: 'Digitized', processing: 'Processing', queued: 'Queued' };
  // Record types are stored lowercase ('baptism'); show them as words ('Baptism').
  const recordTypeLabel = (t) => (t ? (t.charAt(0).toUpperCase() + t.slice(1)).replace(/-/g, ' ') : '—');
  const badgeClass  = { digitized: 'badge-green', processing: 'badge-amber', queued: 'badge-gray' };

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    return div.innerHTML;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  /* Resolve a stored S3 path (ParishRecord.fileURL) into a real, fetchable
     URL — same pattern as announcements.js's resolveMediaUrl and
     user-my-requests.js's openOfficialCertificate: the bucket is private,
     so a bare path is stored and a signed URL (1hr) is generated on demand,
     cached ~55 minutes so re-opening the same record doesn't re-sign it. */
  const fileUrlCache = new Map(); // path -> { url, expiresAt }
  async function resolveFileUrl(path) {
    if (!path) return '';
    const cached = fileUrlCache.get(path);
    if (cached && cached.expiresAt > Date.now()) return cached.url;

    const { url } = await getUrl({ path, options: { expiresIn: 3600 } });
    const resolved = url.toString();
    fileUrlCache.set(path, { url: resolved, expiresAt: Date.now() + 55 * 60 * 1000 });
    return resolved;
  }

  /* Parents aren't on ParishRecord; a released certificate's request holds them.
     If this fails the duplicate check still works, it just can't use parents. */
  async function loadLinkedParents() {
    try {
      const rows = [];
      let nextToken = null;
      do {
        const res = await client.models.CertificateRequest.list({ limit: 1000, nextToken, filter: { linkedRecordId: { attributeExists: true } } });
        if (res.errors) throw new Error(res.errors.map(e => e.message).join('; '));
        rows.push(...res.data);
        nextToken = res.nextToken;
      } while (nextToken);
      linkedParents = parentsByRecord(rows);
      dupesCache = null; // parents change what counts as a duplicate
      renderRecords();
    } catch (err) {
      console.error("Couldn't load parents for the duplicate check:", err);
    }
  }
  loadLinkedParents();

  /* --- Live data --- */
  client.models.ParishRecord.observeQuery().subscribe({
    next: ({ items }) => {
      records = items;
      loaded = true;
      // Drop ticks for records that no longer exist (deleted here or elsewhere)
      const ids = new Set(items.map(r => r.id));
      selected.forEach(id => { if (!ids.has(id)) selected.delete(id); });
      renderStats();
      renderRecords();
    },
    error: (err) => {
      console.error('Failed to load records:', err);
      tbody.innerHTML = `<tr><td colspan="8" class="text-center text-red-500 text-sm py-8">Couldn't load records.</td></tr>`;
    },
  });

  /* ------------------------------------------
     STAT COUNTERS
  ------------------------------------------ */
  function renderStats() {
    const digitized = records.filter(r => r.status === 'digitized').length;
    const pending    = records.filter(r => r.status === 'processing' || r.status === 'queued').length;

    document.getElementById('stat-total').textContent      = records.length.toLocaleString();
    document.getElementById('stat-digitized').textContent  = digitized.toLocaleString();
    document.getElementById('stat-pending').textContent    = pending.toLocaleString();
    document.getElementById('stat-digitized-sub').textContent =
      records.length ? `${Math.round((digitized / records.length) * 100)}% of total archive` : 'of total archive';

    // Records whose entry was created this calendar month (replaces a fixed "6.8 GB of 10 GB" storage figure).
    const now = new Date();
    const thisMonth = records.filter(r => {
      const d = new Date(r.createdAt);
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }).length;
    document.getElementById('stat-month').textContent = thisMonth.toLocaleString();
    document.getElementById('stat-month-sub').textContent =
      `new records in ${now.toLocaleDateString('en-US', { month: 'long' })}`;
  }

  /* ------------------------------------------
     STAT CARDS AS QUICK FILTERS
     Total clears the status quick-filter (and search/type/date, so the
     count on screen always matches the card you clicked); Digitized /
     Pending jump straight to those rows.
  ------------------------------------------ */
  let statusQuickFilter = ''; // '', 'digitized', 'pending', or 'month' (added this calendar month)

  const statCardsByStatus = [
    { card: document.getElementById('stat-total').closest('.stat-card'),     status: '' },
    { card: document.getElementById('stat-digitized').closest('.stat-card'), status: 'digitized' },
    { card: document.getElementById('stat-pending').closest('.stat-card'),   status: 'pending' },
    { card: document.getElementById('stat-month').closest('.stat-card'),     status: 'month' },
  ];

  statCardsByStatus.forEach(({ card, status }) => {
    card.classList.add('stat-card-clickable');
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    const activate = () => {
      statusQuickFilter = status;
      updateActiveStatCard();
      renderRecords();
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  });

  function updateActiveStatCard() {
    statCardsByStatus.forEach(({ card, status }) => {
      card.classList.toggle('stat-card-active', statusQuickFilter === status);
    });
  }

  /* --- Sorting (click a column heading; click again to reverse) --- */
  let sortKey = 'createdAt';
  let sortDir = 'desc';
  const isDateKey = (k) => k === 'createdAt' || k === 'dateOfEvent';
  const sortValue = (r, key) => {
    if (isDateKey(key)) return r[key] ? new Date(r[key]).getTime() : null;
    return (r[key] || '').toString().toLowerCase();
  };
  function compareRecords(a, b) {
    const va = sortValue(a, sortKey), vb = sortValue(b, sortKey);
    // Empty values always sink to the bottom, whichever way it's sorted
    const ea = va === null || va === '', eb = vb === null || vb === '';
    if (ea || eb) return ea && eb ? 0 : ea ? 1 : -1;
    const c = va < vb ? -1 : va > vb ? 1 : 0;
    return sortDir === 'asc' ? c : -c;
  }
  function updateSortHeaders() {
    document.querySelectorAll('.sort-btn').forEach(btn => {
      const active = btn.dataset.sort === sortKey;
      btn.closest('th').setAttribute('aria-sort', active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
      btn.dataset.dir = active ? sortDir : '';
    });
  }
  document.querySelectorAll('.sort-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (sortKey === btn.dataset.sort) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      else { sortKey = btn.dataset.sort; sortDir = isDateKey(sortKey) ? 'desc' : 'asc'; }
      updateSortHeaders();
      renderRecords();
    });
  });
  updateSortHeaders();

  /* The duplicate check is the slow part of a render, so it only reruns when the records change. */
  let dupesCache = null;
  let dupesFor = null;
  function currentDupes() {
    if (dupesFor !== records || !dupesCache) { dupesCache = duplicateIds(recordsWithParents()); dupesFor = records; }
    return dupesCache;
  }

  // Everything a search can match, in one lowercase string.
  const searchText = (r) => [
    r.fullName, r.type, recordTypeLabel(r.type), r.officiant, r.addedByName,
    r.bookNo, r.pageNo, r.lineNo, r.bookNo && r.pageNo ? `${r.bookNo}/${r.pageNo}` : '',
  ].filter(Boolean).join(' ').toLowerCase();

  function renderRecords() {
    if (!loaded) return; // the "Loading records…" row stays until the first data arrives

    // Search words can come in any order: "villaruel ricardo" finds "Ricardo Domingo Villaruel".
    const words   = searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const typeVal = typeFilter.value;
    const dateVal = dateFilter.value;
    const byEvent = dateBasis.value === 'event';
    const now = new Date();

    const dupes = currentDupes();
    const filtered = records.filter(r => {
      const text = searchText(r);
      const matchesQuery = words.every(w => text.includes(w));

      const matchesType = !typeVal || r.type === typeVal.toLowerCase();

      let matchesDate = true;
      if (dateVal) {
        const days = parseInt(dateVal, 10);
        const when = byEvent ? r.dateOfEvent : r.createdAt;
        // A record with no event date can't be in a date-of-event range
        matchesDate = !!when && (now - new Date(when)) / (1000 * 60 * 60 * 24) <= days;
      }

      let matchesStatus = true;
      if (statusQuickFilter === 'pending') matchesStatus = r.status === 'processing' || r.status === 'queued';
      else if (statusQuickFilter === 'month') {
        const d = new Date(r.createdAt);
        matchesStatus = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
      } else if (statusQuickFilter) matchesStatus = r.status === statusQuickFilter;

      return matchesQuery && matchesType && matchesDate && matchesStatus;
    });

    tbody.innerHTML = '';
    visibleIds = filtered.map(r => r.id);

    if (filtered.length === 0) {
      const archiveEmpty = records.length === 0;
      document.getElementById('empty-title').textContent = archiveEmpty ? 'No records yet' : 'No records match your filters';
      document.getElementById('empty-sub').textContent = archiveEmpty
        ? 'Scan a document, upload a file, or add a record by hand to start the archive.'
        : 'Try a different search term or filter.';
      emptyState.classList.remove('hidden');
    } else {
      emptyState.classList.add('hidden');
      filtered.slice().sort(compareRecords).forEach(r => {
        const tr = document.createElement('tr');
        tr.classList.toggle('row-selected', selected.has(r.id));
        tr.innerHTML = `
          <td class="col-select head-admin-only"><input type="checkbox" class="row-check row-select" data-id="${r.id}" aria-label="Select ${escapeHtml(r.fullName)}" ${selected.has(r.id) ? 'checked' : ''} /></td>
          <td class="font-medium text-gray-900">${escapeHtml(r.fullName)}${dupes.has(r.id) ? ' <span class="dup-tag" title="Same type and name as another record — check it isn’t a duplicate">Possible duplicate</span>' : ''}</td>
          <td>${escapeHtml(recordTypeLabel(r.type))}</td>
          <td>${formatDate(r.dateOfEvent)}</td>
          <td>${formatDate(r.createdAt)}</td>
          <td>${escapeHtml(r.addedByName)}</td>
          <td><span class="badge ${badgeClass[r.status] || 'badge-gray'}" data-sd-status="s-${r.id}:${r.status}">${statusLabel[r.status] || r.status}</span></td>
          <td class="text-right whitespace-nowrap">
            <button type="button" class="act-btn row-action row-view" data-id="${r.id}">View</button>
            <button type="button" class="act-btn row-action row-edit head-admin-only" data-id="${r.id}">Edit</button>
            <button type="button" class="act-btn act-danger row-action row-action-danger row-delete head-admin-only" data-id="${r.id}">Delete…</button>
          </td>
        `;
        tbody.appendChild(tr);
      });
    }

    resultsCount.textContent = `${filtered.length} record${filtered.length === 1 ? '' : 's'}`;
    updateBulkBar();
  }

  function updateBulkBar() {
    const n = selected.size;
    bulkBar.classList.toggle('hidden', n === 0);
    bulkCount.textContent = `${n} record${n === 1 ? '' : 's'} selected`;
    const shownTicked = visibleIds.filter(id => selected.has(id)).length;
    selectAll.checked = visibleIds.length > 0 && shownTicked === visibleIds.length;
    selectAll.indeterminate = shownTicked > 0 && shownTicked < visibleIds.length;
  }

  let searchTimer;
  searchInput.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderRecords, 200); });
  typeFilter.addEventListener('change', renderRecords);
  dateFilter.addEventListener('change', renderRecords);
  dateBasis.addEventListener('change', renderRecords);

  tbody.addEventListener('click', (e) => {
    const btn = e.target.closest('.row-action');
    if (!btn) return;
    if (btn.classList.contains('row-edit')) openEditModal(btn.dataset.id);
    else if (btn.classList.contains('row-delete')) deleteRecords([btn.dataset.id]);
    else openViewModal(btn.dataset.id);
  });

  /* --- Row selection + batch delete (Head Admin only) --- */
  tbody.addEventListener('change', (e) => {
    const box = e.target.closest('.row-select');
    if (!box) return;
    if (box.checked) selected.add(box.dataset.id); else selected.delete(box.dataset.id);
    box.closest('tr').classList.toggle('row-selected', box.checked);
    updateBulkBar();
  });

  // Ticks / unticks only the rows currently shown, so filters narrow what "all" means.
  selectAll.addEventListener('change', () => {
    visibleIds.forEach(id => { if (selectAll.checked) selected.add(id); else selected.delete(id); });
    renderRecords();
  });

  document.getElementById('bulk-cancel').addEventListener('click', () => {
    selected.clear();
    renderRecords();
  });

  bulkDeleteBtn.addEventListener('click', () => deleteRecords([...selected]));

  /* Deletes the archive entries only — the scanned files stay in storage,
     since a certificate request may still point at the same file. */
  async function deleteRecords(ids) {
    if (!isHeadAdmin()) { showToast('Only the Head Admin can delete records.', true); return false; }
    if (!ids.length) return false;
    const first = records.find(r => r.id === ids[0]);
    const what = ids.length === 1 ? `the record for "${first?.fullName || 'this person'}"` : `${ids.length} records`;
    const sure = await confirmDialog({
      title: `Delete ${what}?`,
      message: `${binNote('ParishRecord')} The scanned files stay in storage.`,
      confirmLabel: ids.length === 1 ? 'Delete record' : `Delete ${ids.length} records`,
      tone: 'danger',
    });
    if (!sure) return false;

    bulkDeleteBtn.disabled = true;
    const results = await Promise.all(ids.map(async (id) => {
      try {
        const { errors } = await client.models.ParishRecord.delete({ id });
        if (errors) throw new Error(errors.map(e => e.message).join('; '));
        selected.delete(id);
        return true;
      } catch (err) {
        console.error('Failed to delete record:', id, err);
        return false;
      }
    }));
    bulkDeleteBtn.disabled = false;

    const done = results.filter(Boolean).length;
    const failed = results.length - done;
    if (failed) showToast(`${done} deleted, ${failed} couldn't be deleted. Please try again.`, true);
    else showToast(isArchiving('ParishRecord') ? `${done === 1 ? 'Record' : `${done} records`} moved to the Recycle Bin.` : (done === 1 ? 'Record deleted.' : `${done} records deleted.`));
    renderRecords();
    return done > 0;
  }


  /* --- Modals --- */
  const uploadModal    = document.getElementById('upload-modal');
  const newRecordModal = document.getElementById('new-record-modal');
  const viewRecordModal = document.getElementById('view-record-modal');
  const viewRecordBody   = document.getElementById('view-record-body');
  const editRecordModal  = document.getElementById('edit-record-modal');
  const allModals = [uploadModal, newRecordModal, viewRecordModal, editRecordModal];
  let viewingId = null; // record open in the View modal
  let editingId = null; // record open in the Edit modal

  document.getElementById('btn-upload').addEventListener('click', () => openModal(uploadModal));

  // Scan Document — OCR screen (see scanner/scan-screen.js). showToast is a
  // function declaration further down, so it's already available here.
  const scanScreen = initScanScreen({ showToast, getRecords: recordsWithParents });
  document.getElementById('btn-scan').addEventListener('click', () => scanScreen.open());
  document.getElementById('btn-new-record').addEventListener('click', () => openModal(newRecordModal));

  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.closest('.modal-overlay')));
  });

  allModals.forEach(modal => {
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(modal); });
  });

  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const openModals = []; // stack: the last one is on top, with the element to give focus back to
  const visibleFocusable = (modal) => [...modal.querySelectorAll(FOCUSABLE)].filter(el => el.getClientRects().length);

  document.addEventListener('keydown', (e) => {
    const top = openModals[openModals.length - 1];
    if (!top) return;
    if (e.key === 'Escape') { closeModal(top.modal); return; }
    if (e.key === 'Tab') { // keep Tab inside the dialog
      const items = visibleFocusable(top.modal);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !top.modal.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !top.modal.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    }
  });

  function openModal(modal) {
    if (openModals.some(o => o.modal === modal)) return;
    openModals.push({ modal, opener: document.activeElement });
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    // Focus the first field, or the close button when there are none
    const target = modal.querySelector('input:not([type="hidden"]):not([type="file"]), select, textarea') || visibleFocusable(modal)[0];
    if (target) setTimeout(() => target.focus(), 0);
  }
  function closeModal(modal) {
    if (modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    const i = openModals.findIndex(o => o.modal === modal);
    const opener = i >= 0 ? openModals.splice(i, 1)[0].opener : null;
    if (!openModals.length) document.body.style.overflow = '';
    if (opener && opener.focus && document.contains(opener)) opener.focus();
  }

  async function loadTranscript(fileURL) {
    try {
      const url = await resolveFileUrl(fileURL + SCAN_SUFFIX);
      const res = await fetch(url);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  function transcriptHtml(t) {
    const fields = Object.entries(t.fields || {});
    return `
      <div class="mt-4">
        <p class="so-detail-label">Scanned Text${t.documentType ? ` · ${escapeHtml(t.documentType)}` : ''}${t.confidence ? ` · ${t.confidence}% read clearly` : ''}</p>
        ${fields.length ? `<div class="so-detail-grid mt-2">${fields.map(([k, v]) => `
          <div><p class="so-detail-label">${escapeHtml(k)}</p><p class="so-detail-value">${escapeHtml(v)}</p></div>`).join('')}</div>` : ''}
        ${t.text ? `<pre class="scan-record-text">${escapeHtml(t.text)}</pre>` : ''}
      </div>`;
  }

  async function openViewModal(id) {
    const r = records.find(x => x.id === id);
    if (!r) return;
    viewingId = id;
    logActivity('View', `Parish Record — ${r.type || 'Record'}: ${r.fullName || ''}`, { targetType: 'ParishRecord', targetId: r.id });

    const detailGridHtml = `
      <div class="so-detail-grid">
        <div><p class="so-detail-label">Full Name</p><p class="so-detail-value">${escapeHtml(r.fullName)}</p></div>
        <div><p class="so-detail-label">Record Type</p><p class="so-detail-value">${escapeHtml(recordTypeLabel(r.type))}</p></div>
        <div><p class="so-detail-label">Status</p><p class="so-detail-value">${statusLabel[r.status] || r.status}</p></div>
        <div><p class="so-detail-label">Date of Event</p><p class="so-detail-value">${formatDate(r.dateOfEvent)}</p></div>
        <div><p class="so-detail-label">Officiant</p><p class="so-detail-value">${escapeHtml(r.officiant) || '—'}</p></div>
        <div><p class="so-detail-label">Added By</p><p class="so-detail-value">${escapeHtml(r.addedByName) || '—'}</p></div>
        <div><p class="so-detail-label">Date Added</p><p class="so-detail-value">${formatDate(r.createdAt)}</p></div>
      </div>`;

    // A record with a scanned file shows the document itself; the details grid
    // is only the fallback for records without a file (or one that won't load).
    // fileURL is a bare S3 path (bucket is private), not a directly-usable
    // link, so it's resolved to a signed URL first, as user-my-requests.js's
    // openOfficialCertificate does for the same field.
    const card = viewRecordModal.querySelector('.modal-card');
    const title = viewRecordModal.querySelector('.modal-title');
    const showDetails = (note = '') => {
      card.style.maxWidth = '';
      title.textContent = 'Record Details';
      viewRecordBody.innerHTML = detailGridHtml + note;
    };

    if (!r.fileURL) {
      showDetails();
      openModal(viewRecordModal);
      return;
    }

    card.style.maxWidth = 'min(52rem, 95vw)';
    title.textContent = `${recordTypeLabel(r.type)} — ${r.fullName || 'Record'}`;
    viewRecordBody.innerHTML = `<p class="text-sm text-gray-400 text-center py-10">Loading scanned file…</p>`;
    openModal(viewRecordModal);

    try {
      const url = await resolveFileUrl(r.fileURL);
      // Guard against the modal having moved on to a different record
      // (or closed) while the signed URL was resolving.
      if (viewRecordModal.classList.contains('hidden') || viewingId !== id) return;
      const safe = escapeHtml(url);
      const isPdf = /\.pdf$/i.test(r.fileURL);
      viewRecordBody.innerHTML = `
        ${isPdf
          ? `<iframe src="${safe}" title="Scanned record" style="width:100%;height:70vh;border:0;border-radius:8px;"></iframe>`
          : `<img id="view-record-image" src="${safe}" alt="Scanned ${escapeHtml(recordTypeLabel(r.type))} of ${escapeHtml(r.fullName)}" style="display:block;width:100%;max-height:75vh;object-fit:contain;border-radius:8px;background:#f5f5f4;" />`}
        <div class="mt-3"><a href="${safe}" target="_blank" rel="noopener" class="certificate-chip">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6v6M10 14L20 4"/></svg>
          Open in a new tab
        </a></div>`;
      document.getElementById('view-record-image')?.addEventListener('error', () => {
        showDetails(`<p class="text-xs text-red-500 mt-3">Couldn't display the scanned file.</p>`);
      });
    } catch (err) {
      console.error('Failed to resolve scanned file URL:', err);
      showDetails(`<p class="text-xs text-red-500 mt-3">Couldn't load the scanned file.</p>`);
    }
  }


  /* --- Edit / delete a record (Head Admin only) --- */
  document.getElementById('view-edit').addEventListener('click', () => {
    closeModal(viewRecordModal);
    openEditModal(viewingId);
  });

  document.getElementById('view-delete').addEventListener('click', async () => {
    if (await deleteRecords([viewingId])) closeModal(viewRecordModal);
  });

  function openEditModal(id) {
    if (!isHeadAdmin()) { showToast('Only the Head Admin can edit records.', true); return; }
    const r = records.find(x => x.id === id);
    if (!r) return;
    editingId = id;

    const typeSelect = document.getElementById('edit-type');
    // Keep a type the dropdown doesn't list (e.g. from a printed certificate) instead of losing it
    typeSelect.querySelectorAll('option[data-extra]').forEach(o => o.remove());
    if (r.type && ![...typeSelect.options].some(o => o.value === r.type)) {
      const opt = new Option(r.type, r.type);
      opt.dataset.extra = '1';
      typeSelect.add(opt);
    }

    document.getElementById('edit-name').value      = r.fullName || '';
    typeSelect.value                                = r.type || '';
    document.getElementById('edit-status').value    = r.status || 'digitized';
    document.getElementById('edit-date').value      = r.dateOfEvent || '';
    document.getElementById('edit-officiant').value = r.officiant || '';
    openModal(editRecordModal);
  }

  document.getElementById('edit-record-submit').addEventListener('click', async () => {
    if (!isHeadAdmin()) { showToast('Only the Head Admin can edit records.', true); return; }
    const fullName  = document.getElementById('edit-name').value.trim();
    const type      = document.getElementById('edit-type').value;
    const officiant = document.getElementById('edit-officiant').value.trim();

    if (!fullName || !type) { showToast('Please fill in name and type.', true); return; }
    if (!(await confirmNotDuplicate(recordsWithParents(), { fullName, type, dateOfEvent: document.getElementById('edit-date').value }, { excludeId: editingId }))) return;

    const submitBtn = document.getElementById('edit-record-submit');
    submitBtn.disabled = true;
    try {
      const result = await client.models.ParishRecord.update({
        id: editingId,
        fullName,
        type,
        status: document.getElementById('edit-status').value,
        dateOfEvent: document.getElementById('edit-date').value || null,
        officiant: officiant || null,
      });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));

      closeModal(editRecordModal);
      showToast(`Record for "${fullName}" updated.`);
    } catch (err) {
      console.error('Failed to update record:', err);
      showToast(err.message || "Couldn't update the record.", true);
    } finally {
      submitBtn.disabled = false;
    }
  });


  /* --- Upload modal — real S3 upload via Amplify Storage, same pattern
     as the Cloud Access upload (now in Sacra ITech). Stored under cloudFiles/parishRecords/ so it
     reuses the 'cloudFiles/*' path already allowed in storage/resource.ts
     (guest read/write/delete) rather than needing a new backend deploy. --- */
  const dropzone       = document.getElementById('upload-dropzone');
  const fileInput       = document.getElementById('upload-file-input');
  const uploadFilename   = document.getElementById('upload-filename');

  const uploadError = document.getElementById('upload-error');
  const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
  const ALLOWED_UPLOAD = /\.(pdf|jpe?g|png)$/i;

  // Returns a message if the file can't be uploaded, otherwise ''. Drag-and-drop skips the input's accept list, so it is checked here.
  function uploadProblem(file) {
    if (!ALLOWED_UPLOAD.test(file.name)) return 'Only PDF, JPG or PNG files can be uploaded.';
    if (file.size > MAX_UPLOAD_BYTES) return `That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is 20 MB.`;
    if (file.size === 0) return 'That file is empty.';
    return '';
  }

  function showPickedFile(file) {
    const problem = file ? uploadProblem(file) : '';
    uploadError.textContent = problem;
    uploadError.classList.toggle('hidden', !problem);
    if (problem) { fileInput.value = ''; uploadFilename.classList.add('hidden'); return; }
    if (file) {
      uploadFilename.textContent = `Selected: ${file.name}`;
      uploadFilename.classList.remove('hidden');
    }
  }

  fileInput.addEventListener('change', () => showPickedFile(fileInput.files[0]));

  ['dragover', 'dragenter'].forEach(evt => dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add('dragover'); }));
  ['dragleave', 'dragend'].forEach(evt => dropzone.addEventListener(evt, () => dropzone.classList.remove('dragover')));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
      fileInput.files = e.dataTransfer.files;
      showPickedFile(e.dataTransfer.files[0]);
    }
  });

  document.getElementById('upload-submit').addEventListener('click', async () => {
    const type = document.getElementById('upload-type').value;
    const name = readNameFields('upload-name');

    if (!fileInput.files.length) { showToast('Please select a file to upload.', true); return; }
    const problem = uploadProblem(fileInput.files[0]);
    if (problem) { showToast(problem, true); return; }
    if (!type || !nameFieldsFilled('upload-name')) { showToast('Please fill in record type and name.', true); return; }

    const fullName = formatFullName(name);
    if (!(await confirmNotDuplicate(recordsWithParents(), { fullName, type: type.toLowerCase() }))) return;
    const file = fileInput.files[0];
    const submitBtn = document.getElementById('upload-submit');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Uploading…';

    try {
      // Keep the extension, but not whatever else the filename holds (spaces, slashes, accents, "../")
      const ext = (file.name.match(/\.(pdf|jpe?g|png)$/i) || [''])[0].toLowerCase();
      const path = `cloudFiles/parishRecords/${Date.now()}_${crypto.randomUUID()}${ext}`;
      await uploadData({ path, data: file }).result;

      const result = await client.models.ParishRecord.create({
        fullName,
        type: type.toLowerCase(),
        addedByName: currentUserName() || 'Parish Office',
        dateOfEvent: document.getElementById('upload-date').value || null,
        officiant: document.getElementById('upload-officiant').value.trim() || null,
        // The file is already stored and viewable; nothing else processes it, so it isn't left "Processing" forever
        status: 'digitized',
        fileURL: path, // bare S3 path — resolved to a signed URL on demand, see resolveFileUrl()
      });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));

      closeModal(uploadModal);
      showToast(`"${fullName}" uploaded to the archive.`);
      fileInput.value = '';
      uploadFilename.classList.add('hidden');
      document.getElementById('upload-type').value = '';
      document.getElementById('upload-date').value = '';
      document.getElementById('upload-officiant').value = '';
      uploadError.classList.add('hidden');
      setNameFields('upload-name', null);
    } catch (err) {
      console.error('Failed to save record:', err);
      showToast(err.message || "Couldn't save the record.", true);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Upload Record';
    }
  });


  /* --- New Record modal (manual entry) --- */
  document.getElementById('new-record-submit').addEventListener('click', async () => {
    const name      = readNameFields('new-name');
    const type      = document.getElementById('new-type').value;
    const date      = document.getElementById('new-date').value;

    if (!nameFieldsFilled('new-name') || !type || !date) { showToast('Please fill in name, type, and date.', true); return; }

    const fullName = formatFullName(name);
    if (!(await confirmNotDuplicate(recordsWithParents(), { fullName, type: type.toLowerCase(), dateOfEvent: date }))) return;

    try {
      const result = await client.models.ParishRecord.create({
        fullName,
        type: type.toLowerCase(),
        dateOfEvent: date,
        addedByName: currentUserName() || 'Parish Office',
        status: 'digitized',
      });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));

      closeModal(newRecordModal);
      showToast(`Record for "${fullName}" saved.`);
      setNameFields('new-name', null);
      document.getElementById('new-type').value = '';
      document.getElementById('new-date').value = '';
    } catch (err) {
      console.error('Failed to save record:', err);
      showToast(err.message || "Couldn't save the record.", true);
    }
  });



});