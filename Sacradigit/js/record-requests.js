/* ============================================
   SacraDigit Admin — Record Requests Scripts (AWS Amplify)
   Backed by the CertificateRequest model
   (requesterName, certificateType, purpose, status,
   linkedRecordId, createdAt). Status flow:
   pending -> approved -> released, or -> rejected.
   ============================================ */

import { client } from '../../shared/js/amplify-init.js';
import { uploadData, getUrl } from 'aws-amplify/storage';
import { setNameFields, readNameFields, nameFieldsFilled, isNameEmpty, formatFullName } from '../../shared/js/name-utils.js';
import { notifyCertificateUpdate } from '../../shared/js/email-notify.js';
import { createMarriageForm, MARRIAGE_STEPS } from '../../shared/js/marriage-request-form.js';
import { createCertStepForm } from '../../shared/js/certificate-step-forms.js';
import { lookupPerson, splitFullName } from './seed-data/family-directory.js';
import { showToast, confirmDialog, reasonDialog, reportEmail } from './admin-ui.js';
import { can } from '../../shared/js/permissions.js';
import { currentUser, currentUserName } from '../../shared/js/auth.js';
import { attachMockAutofill } from '../../shared/js/mock-autofill.js';
import { trackArrivals, isFresh } from '../../shared/js/motion.js'; // new rows arrive gold (motion-guide.html)

// CertificateRequest has no dedicated email field — a parishioner's own
// request carries their address in the Cognito "owner" field as
// `${sub}::${email}` (identityClaim is cognito:username = email), same
// convention as Sacradigit/blessings.js.
const recipientEmail = (r) => r?.email || ''; // saved when the parishioner submits; never the owner (staff for office-made requests)
const certEmail = (r, status, reason) => notifyCertificateUpdate({ to: recipientEmail(r), name: r.requesterName, certificateType: r.certificateType, status, reason });
import { trackingId } from '../../shared/js/tracking-id.js';
import { localISO } from '../../shared/js/local-date.js';

document.addEventListener('DOMContentLoaded', () => {

  let requests = []; // kept in sync via observeQuery, each has .id

  const badgeClass = {
    pending:  'badge-amber',
    approved: 'badge-green',
    released: 'badge-blue',
    rejected: 'badge-red',
  };
  const statusLabel = {
    pending: 'Pending', approved: 'Approved', released: 'Released', rejected: 'Rejected',
  };

  // Certificate types that have a print-ready template + "Generate Certificate" flow.
  const GENERATABLE_CERT_TYPES = new Set(['Baptismal Certificate', 'Confirmation Certificate', 'First Communion Certificate', 'Marriage Certificate', 'Death Certificate']);

  /* ------------------------------------------
     1. DOM REFERENCES
     Resolved up front, before any function that
     might use them can possibly run — avoids
     "used before initialization" errors when
     renderRequests() fires on first paint.
  ------------------------------------------ */
  const tbody          = document.getElementById('requests-tbody');
  const emptyState      = document.getElementById('empty-state');
  const resultsCount    = document.getElementById('results-count');
  const searchInput     = document.getElementById('search-input');
  const statusFilter     = document.getElementById('status-filter');
  const typeFilter        = document.getElementById('type-filter');
  const clearFiltersBtn    = document.getElementById('btn-clear-filters');

  const uploadModal      = document.getElementById('upload-modal');
  const newRequestModal   = document.getElementById('new-request-modal');
  const rejectModal        = document.getElementById('reject-modal');
  const viewModal            = document.getElementById('view-modal');
  const generateCertModal      = document.getElementById('generate-cert-modal');
  const generateConfirmationCertModal = document.getElementById('generate-confirmation-cert-modal');
  const generateFirstCommunionCertModal = document.getElementById('generate-first-communion-cert-modal');
  const generateMarriageCertModal = document.getElementById('generate-marriage-cert-modal');
  const generateDeathCertModal = document.getElementById('generate-death-cert-modal');

  const dropzone         = document.getElementById('upload-dropzone');
  const fileInput          = document.getElementById('upload-file-input');
  const uploadFilename       = document.getElementById('upload-filename');
  const uploadRequestSelect    = document.getElementById('upload-request');

  const rejectTargetName  = document.getElementById('reject-target-name');

  const viewName            = document.getElementById('view-name');
  const viewStatusBadge      = document.getElementById('view-status-badge');
  const viewType                = document.getElementById('view-type');
  const viewDate                  = document.getElementById('view-date');
  const viewPurpose                 = document.getElementById('view-purpose');
  const viewLinkedWrap                = document.getElementById('view-linked-wrap');


  const bulkBar = document.getElementById('req-bulk-bar');
  const selectAll = document.getElementById('req-select-all');

  let rejectTargetId = null;
  const selectedIds = new Set();   // pending requests ticked for "Approve selected"
  let shownPendingIds = [];

  /* ------------------------------------------
     2. HELPERS
  ------------------------------------------ */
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

  function openModal(modal) {
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(modal) {
    if (modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function closeAllModals() {
    [uploadModal, newRequestModal, rejectModal, viewModal, generateCertModal, generateConfirmationCertModal, generateFirstCommunionCertModal, generateMarriageCertModal, generateDeathCertModal].forEach(closeModal);
  }


  /* ------------------------------------------
     3. LIVE DATA
  ------------------------------------------ */
  client.models.CertificateRequest.observeQuery().subscribe({
    next: ({ items, isSynced }) => {
      requests = items;
      trackArrivals('requests', items.map(r => r.id), isSynced);
      renderStats();
      renderRequests();
    },
    error: (err) => {
      console.error('Failed to load requests:', err);
      tbody.innerHTML = `<tr><td colspan="7" class="text-center text-red-500 text-sm py-8">Couldn't load requests.</td></tr>`;
    },
  });

  /* ------------------------------------------
     4. STAT COUNTERS
     "Approved" counts requests that are approved
     but not yet released — released ones still
     count toward Total, and show their own status
     badge in the table, just not a dedicated card.
  ------------------------------------------ */
  function renderStats() {
    document.getElementById('stat-total').textContent    = requests.length;
    document.getElementById('stat-pending').textContent  = requests.filter(r => r.status === 'pending').length;
    document.getElementById('stat-approved').textContent = requests.filter(r => r.status === 'approved').length;
    document.getElementById('stat-rejected').textContent = requests.filter(r => r.status === 'rejected').length;
  }

  /* ------------------------------------------
     4b. STAT CARDS AS QUICK FILTERS
     Total clears the status filter (and search
     query, so the count on screen always matches
     the card you clicked); Pending / Approved /
     Rejected jump straight to those rows.
  ------------------------------------------ */
  const statCardsByStatus = [
    { card: document.getElementById('stat-total').closest('.stat-card'),    status: '' },
    { card: document.getElementById('stat-pending').closest('.stat-card'),  status: 'pending' },
    { card: document.getElementById('stat-approved').closest('.stat-card'), status: 'approved' },
    { card: document.getElementById('stat-rejected').closest('.stat-card'), status: 'rejected' },
  ];

  statCardsByStatus.forEach(({ card, status }) => {
    card.classList.add('stat-card-clickable');
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    const activate = () => {
      searchInput.value = '';
      statusFilter.value = status;
      renderRequests();
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  });

  function updateActiveStatCard() {
    statCardsByStatus.forEach(({ card, status }) => {
      card.classList.toggle('stat-card-active', statusFilter.value === status);
    });
  }

  /* ------------------------------------------
     5. RENDER TABLE based on current filters
  ------------------------------------------ */
  function renderRequests() {
    const query      = searchInput.value.trim().toLowerCase();
    const statusVal  = statusFilter.value;
    const typeVal    = typeFilter.value;

    updateActiveStatCard();

    const sorted = requests.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const filtered = sorted.filter(r => {
      const matchesQuery  = !query || (r.requesterName || '').toLowerCase().includes(query) || (r.certificateType || '').toLowerCase().includes(query);
      const matchesStatus = !statusVal || r.status === statusVal;
      const matchesType   = !typeVal || r.certificateType === typeVal;
      return matchesQuery && matchesStatus && matchesType;
    });

    tbody.innerHTML = '';
    shownPendingIds = filtered.filter(r => r.status === 'pending').map(r => r.id);
    selectedIds.forEach(id => { if (!shownPendingIds.includes(id)) selectedIds.delete(id); });

    if (filtered.length === 0) {
      paintEmptyState(query, statusVal, typeVal);
      emptyState.classList.remove('hidden');
    } else {
      emptyState.classList.add('hidden');
      filtered.forEach((r) => {
        const tr = document.createElement('tr');
        if (isFresh('requests', r.id)) tr.className = 'sd-row-new';
        const who = escapeHtml(r.requesterName);

        // Every row can be opened. The Head Admin and the Secretary can both
        // approve / reject pending ones and release approved ones.
        // Generate sits on the row once a request is approved (print, then Release);
        // before that it's inside View, so pending rows keep to View / Approve / Reject.
        const certBtn = r.status === 'approved' && GENERATABLE_CERT_TYPES.has(r.certificateType)
          ? `<button type="button" class="row-btn row-cert" data-id="${r.id}" data-cert-type="${escapeHtml(r.certificateType)}">Generate</button>`
          : '';
        const viewBtn = `<button type="button" class="row-btn row-view" data-id="${r.id}" aria-label="View ${who}'s request">View</button>`;
        let decision = '';
        if (r.status === 'pending') {
          decision = `
            <button type="button" class="row-btn row-approve" data-id="${r.id}">Approve</button>
            <button type="button" class="row-btn row-reject" data-id="${r.id}">Reject…</button>`;
        } else if (r.status === 'approved') {
          decision = `<button type="button" class="row-btn row-release row-approve" data-id="${r.id}" data-release="1">Release</button>`;
        }

        // Any request can be taken off the list; the Audit Log keeps who did it, why, and what it held.
        const removeBtn = can(currentUser(), 'certificates', 'delete')
          ? `<button type="button" class="row-btn row-remove" data-id="${r.id}" aria-label="Remove ${who}'s request">Remove…</button>`
          : '';

        const label = statusLabel[r.status] || r.status;
        const select = r.status === 'pending'
          ? `<input type="checkbox" class="row-check req-check" data-id="${r.id}" aria-label="Select ${who}'s request" ${selectedIds.has(r.id) ? 'checked' : ''} />`
          : '';

        tr.innerHTML = `
          <td class="col-select">${select}</td>
          <td class="font-medium text-gray-900">${who}${r.linkedRecordId ? ' <span class="badge badge-blue" title="The parishioner’s answers matched a parish record">Verified</span>' : ''}</td>
          <td>${escapeHtml(r.certificateType)}</td>
          <td>${formatDate(r.createdAt)}</td>
          <td class="purpose-cell" title="${escapeHtml(r.purpose)}">${escapeHtml(r.purpose) || '—'}</td>
          <td><span class="badge ${badgeClass[r.status] || 'badge-gray'}" data-sd-status="s-${r.id}:${r.status}">${label}</span></td>
          <td class="text-right"><div class="row-actions">${certBtn}${viewBtn}${decision}${removeBtn}</div></td>
        `;
        tbody.appendChild(tr);
      });
    }

    resultsCount.textContent = `${filtered.length} request${filtered.length === 1 ? '' : 's'}`;
    paintBulkBar();
    refreshUploadDropdown();
  }

  /* No results: say what was searched for, and offer the way out. */
  function paintEmptyState(query, statusVal, typeVal) {
    const filtersOn = !!(query || statusVal || typeVal);
    const title = document.getElementById('empty-title');
    const hint = document.getElementById('empty-hint');
    document.getElementById('empty-clear').classList.toggle('hidden', !filtersOn);
    if (!filtersOn) {
      title.textContent = 'No certificate requests yet';
      hint.textContent = 'Requests from parishioners appear here. To log one made in person or by phone, use “New walk-in request”.';
      return;
    }
    const status = statusVal ? `${(statusLabel[statusVal] || statusVal).toLowerCase()} ` : '';
    const type = typeVal ? `${typeVal.replace(/ Certificate$/, '')} ` : '';
    title.textContent = `No ${status}${type}requests${query ? ` for “${searchInput.value.trim()}”` : ''}`;
    hint.textContent = query ? 'Check the spelling, or search all statuses and types.' : 'Try another status or type.';
  }

  /* ------------------------------------------
     5b. HEAD ADMIN: APPROVE SEVERAL AT ONCE
  ------------------------------------------ */
  function paintBulkBar() {
    const n = selectedIds.size;
    bulkBar.classList.toggle('hidden', n === 0);
    document.getElementById('req-bulk-count').textContent = `${n} selected`;
    document.getElementById('req-bulk-approve').textContent = `Approve ${n}…`;
    selectAll.checked = shownPendingIds.length > 0 && shownPendingIds.every(id => selectedIds.has(id));
    selectAll.indeterminate = n > 0 && !selectAll.checked;
    selectAll.disabled = shownPendingIds.length === 0;
  }

  tbody.addEventListener('change', (e) => {
    const box = e.target.closest('.req-check');
    if (!box) return;
    box.checked ? selectedIds.add(box.dataset.id) : selectedIds.delete(box.dataset.id);
    paintBulkBar();
  });
  selectAll.addEventListener('change', () => {
    shownPendingIds.forEach(id => (selectAll.checked ? selectedIds.add(id) : selectedIds.delete(id)));
    tbody.querySelectorAll('.req-check').forEach(b => { b.checked = selectedIds.has(b.dataset.id); });
    paintBulkBar();
  });
  document.getElementById('req-bulk-clear').addEventListener('click', () => { selectedIds.clear(); renderRequests(); });
  document.getElementById('req-bulk-approve').addEventListener('click', async () => {
    const picked = requests.filter(r => selectedIds.has(r.id) && r.status === 'pending');
    if (!picked.length) return;
    const sure = await confirmDialog({
      title: `Approve ${picked.length} request${picked.length === 1 ? '' : 's'}?`,
      message: 'Each requester gets an email that their request was approved and is being prepared.',
      detail: picked.slice(0, 8).map(r => `• ${r.requesterName} — ${r.certificateType}`).join('\n') + (picked.length > 8 ? `\n…and ${picked.length - 8} more` : ''),
      confirmLabel: `Approve ${picked.length} & email`,
      tone: 'approve',
    });
    if (!sure) return;
    const results = await Promise.all(picked.map(r => approveRequest(r, { quiet: true })));
    const done = results.filter(Boolean).length;
    const notEmailed = picked.filter((r, i) => results[i] && results[i] !== 'sent').map(r => r.requesterName);
    selectedIds.clear();
    renderRequests();
    if (done < picked.length) showToast(`${done} of ${picked.length} approved. The rest couldn’t be updated — please try them again.`, true);
    else if (notEmailed.length) showToast(`${done} approved, but these weren’t emailed (no email on file or sending failed): ${notEmailed.join(', ')}. Please let them know another way.`, true);
    else showToast(`${done} request${done === 1 ? '' : 's'} approved.`);
  });

  async function approveRequest(r, { quiet = false } = {}) {
    try {
      const result = await client.models.CertificateRequest.update({ id: r.id, status: 'approved' });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
      const email = certEmail(r, 'approved');
      if (quiet) return email; // the bulk action reports emails for all of them at once
      reportEmail(email, r.requesterName, `${r.requesterName}’s ${r.certificateType} approved.`);
      return true;
    } catch (err) {
      console.error('Failed to approve request:', err);
      if (!quiet) showToast(err.message || "Couldn't approve the request.", true);
      return false;
    }
  }

  function refreshUploadDropdown() {
    const approved = requests.filter(r => r.status === 'approved');
    uploadRequestSelect.innerHTML = '<option value="">Select an approved request</option>' +
      approved.map(r => `<option value="${r.id}">${escapeHtml(r.requesterName)} — ${escapeHtml(r.certificateType)}</option>`).join('');
  }

  /* ------------------------------------------
     6. ROW ACTIONS (delegated — table is
        re-rendered on every filter/update)
  ------------------------------------------ */
  tbody.addEventListener('click', async (e) => {
    const approveBtn = e.target.closest('.row-approve');
    const rejectBtn  = e.target.closest('.row-reject');
    const viewBtn    = e.target.closest('.row-view');
    const certBtn    = e.target.closest('.row-cert');
    const removeBtn  = e.target.closest('.row-remove');

    if (certBtn) openGenerateFor(certBtn.dataset.id, certBtn.dataset.certType);


    // Approving emails the parishioner, and neither step can be undone here — check first.
    if (approveBtn) {
      const r = requests.find(x => x.id === approveBtn.dataset.id);
      if (!r) return;
      if (!approveBtn.dataset.release) {
        const to = recipientEmail(r);
        const sure = await confirmDialog({
          title: `Approve ${r.requesterName}’s ${r.certificateType}?`,
          message: to ? `We’ll email ${to} that it’s approved and being prepared.` : 'There’s no email on file for this requester, so they won’t be emailed.',
          detail: r.purpose ? `Purpose: ${r.purpose}` : '',
          confirmLabel: to ? 'Approve & email' : 'Approve',
          tone: 'approve',
        });
        if (sure) await approveRequest(r);
        return;
      }
      const sure = await confirmDialog({
        title: `Mark ${r.requesterName}’s ${r.certificateType} as released?`,
        message: 'Do this once the certificate has been handed over or picked up.',
        confirmLabel: 'Mark released',
      });
      if (!sure) return;
      try {
        const result = await client.models.CertificateRequest.update({ id: r.id, status: 'released' });
        if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
        reportEmail(certEmail(r, 'released'), r.requesterName, `${r.requesterName}’s ${r.certificateType} marked released.`);
      } catch (err) {
        console.error('Failed to update request:', err);
        showToast(err.message || "Couldn't update the request.", true);
      }
    }

    if (rejectBtn) openRejectModal(rejectBtn.dataset.id);
    if (viewBtn) openViewModal(viewBtn.dataset.id);
    if (removeBtn) removeRequest(removeBtn.dataset.id);
  });

  /* Remove a request from the list, whatever its status. The reason is written onto the request
     first, so the Audit Log's entry for the deletion carries it along with everything the
     request held (activity-log.js keeps a deleted record's details). */
  async function removeRequest(id) {
    const r = requests.find(x => x.id === id);
    if (!r) return;
    if (!can(currentUser(), 'certificates', 'delete')) { showToast('Only the Head Admin can remove requests.', true); return; }
    const reason = await reasonDialog({
      title: `Remove ${r.requesterName}’s ${r.certificateType}?`,
      message: `It is taken off this list (status: ${statusLabel[r.status] || r.status}). Who removed it, when, the reason and everything the request held stay in the Audit Log.`,
      detail: `Reference ${trackingId('certificate', r.id)}`,
      input: { label: 'Reason for removing', placeholder: 'e.g. Duplicate request, or sent by mistake' },
      confirmLabel: 'Remove',
    });
    if (!reason) return;
    try {
      const by = currentUserName() || 'Parish Office';
      const marked = await client.models.CertificateRequest.update({ id: r.id, rejectionReason: `Removed by ${by}: ${reason}` });
      if (marked.errors) throw new Error(marked.errors.map(e => e.message).join('; '));
      const result = await client.models.CertificateRequest.delete({ id: r.id });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
      selectedIds.delete(r.id);
      showToast(`${r.requesterName}’s ${r.certificateType} was removed. It is recorded in the Audit Log.`);
    } catch (err) {
      console.error('Failed to remove request:', err);
      showToast(err.message || "Couldn't remove the request.", true);
    }
  }

  /* ------------------------------------------
     7. FILTER WIRING
  ------------------------------------------ */
  searchInput.addEventListener('input', renderRequests);
  statusFilter.addEventListener('change', renderRequests);
  typeFilter.addEventListener('change', renderRequests);

  const clearFilters = () => {
    searchInput.value = '';
    statusFilter.value = '';
    typeFilter.value = '';
    renderRequests();
  };
  clearFiltersBtn.addEventListener('click', clearFilters);
  document.getElementById('empty-clear').addEventListener('click', () => { clearFilters(); searchInput.focus(); });

  /* ------------------------------------------
     8. MODAL OPEN BUTTONS
  ------------------------------------------ */
  document.getElementById('btn-upload').addEventListener('click', () => {
    fileInput.value = '';
    uploadFilename.classList.add('hidden');
    uploadRequestSelect.value = '';
    refreshUploadDropdown();
    openModal(uploadModal);
  });

  document.getElementById('btn-new-request').addEventListener('click', () => {
    ['new-requester', 'new-purpose', 'new-notes'].forEach(id => {
      document.getElementById(id).value = '';
    });
    document.getElementById('new-type').value = '';
    document.getElementById('new-date').value = '';
    ['new-requester', 'new-type', 'new-date'].forEach(id => clearFieldError(document.getElementById(id)));
    setWalkInForm('');
    openModal(newRequestModal);
  });

  /* ------------------------------------------
     9. MODAL CLOSE WIRING
  ------------------------------------------ */
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', closeAllModals);
  });

  [uploadModal, newRequestModal, rejectModal, viewModal, generateCertModal, generateConfirmationCertModal, generateFirstCommunionCertModal, generateMarriageCertModal, generateDeathCertModal].forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(modal);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  function setFieldError(input, message) {
    input.classList.add('has-error');
    let msg = input.parentElement.querySelector('.form-error-msg');
    if (!msg) {
      msg = document.createElement('p');
      msg.className = 'form-error-msg';
      input.insertAdjacentElement('afterend', msg);
    }
    msg.textContent = message;
  }

  function clearFieldError(input) {
    input.classList.remove('has-error');
    const msg = input.parentElement.querySelector('.form-error-msg');
    if (msg) msg.remove();
  }

  /* ------------------------------------------
     10. UPLOAD MODAL — attach a signed certificate
         (real S3 upload) to an approved request,
         marks it Released
  ------------------------------------------ */
  fileInput.addEventListener('change', () => {
    if (fileInput.files.length > 0) {
      uploadFilename.textContent = `Selected: ${fileInput.files[0].name}`;
      uploadFilename.classList.remove('hidden');
    }
  });

  ['dragover', 'dragenter'].forEach(evt => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
  });

  ['dragleave', 'dragend'].forEach(evt => {
    dropzone.addEventListener(evt, () => dropzone.classList.remove('dragover'));
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
      fileInput.files = e.dataTransfer.files;
      uploadFilename.textContent = `Selected: ${e.dataTransfer.files[0].name}`;
      uploadFilename.classList.remove('hidden');
    }
  });

  document.getElementById('upload-submit').addEventListener('click', async () => {
    const linkedId = uploadRequestSelect.value;

    if (!fileInput.files.length) {
      showToast('Please select a certificate file to upload.', true);
      return;
    }
    if (!linkedId) {
      showToast('Please select which request this certificate belongs to.', true);
      return;
    }

    const r = requests.find(x => x.id === linkedId);
    const submitBtn = document.getElementById('upload-submit');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Uploading…';

    try {
      const file = fileInput.files[0];
      const path = `certificateUploads/${Date.now()}_${file.name}`;
      await uploadData({ path, data: file }).result;

      const result = await client.models.CertificateRequest.update({ id: linkedId, status: 'released' });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));

      closeModal(uploadModal);
      const doneMsg = `Certificate uploaded — ${r ? r.requesterName : 'request'}'s request marked Released.`;
      if (r) reportEmail(certEmail(r, 'released'), r.requesterName, doneMsg); else showToast(doneMsg);

      fileInput.value = '';
      uploadFilename.classList.add('hidden');
      uploadRequestSelect.value = '';
    } catch (err) {
      console.error('Failed to release request:', err);
      showToast(err.message || "Couldn't upload the certificate.", true);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Mark as Released';
    }
  });

  /* ------------------------------------------
     11. NEW REQUEST MODAL — manual entry
         (walk-in / phone request)
  ------------------------------------------ */
  ['new-requester', 'new-type', 'new-date'].forEach(id => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => clearFieldError(el));
    el.addEventListener('change', () => clearFieldError(el));
  });

  /* Walk-ins for Baptismal, Confirmation, First Communion and Marriage use
     the same step-by-step forms as the parishioner's Request a Certificate
     page (../../shared/js/certificate-step-forms.js, ../../shared/js/marriage-request-form.js), so the
     details are stored the same way and Generate Certificate can prefill
     them. Purpose/Notes move into the last step, "Confirm", and Log Request
     only shows there. (Death certificates have no parishioner form — they
     keep the simple fields.) */
  const WALK_IN_FORMS = {
    'Baptismal Certificate': 'baptismal',
    'Confirmation Certificate': 'confirmation',
    'First Communion Certificate': 'first-communion',
    'Marriage Certificate': 'marriage',
  };
  const newMarriageWrap = document.getElementById('new-marriage-form'); // holds whichever step form is open
  const newCommonFields = document.getElementById('new-common-fields');
  const newCommonHome = document.createComment('purpose/notes home'); // where Purpose/Notes go back to
  newCommonFields.before(newCommonHome);
  const newSubmitBtn = document.getElementById('new-request-submit');
  let walkInForm = null; // { form, labels } for the open step form, else null

  /** Opens the step form for a certificate type name ('' / Death → none). */
  function setWalkInForm(typeName) {
    // Put Purpose/Notes back and clear any form that's open
    newCommonHome.after(newCommonFields);
    newCommonFields.classList.add('mt-3');
    newMarriageWrap.innerHTML = '';
    walkInForm = null;
    newSubmitBtn.classList.remove('hidden');

    const kind = WALK_IN_FORMS[typeName];
    newRequestModal.querySelector('.modal-card').classList.toggle('modal-card-wide', !!kind);
    newMarriageWrap.classList.toggle('hidden', !kind);
    if (!kind) return;

    const opts = {
      toast: showToast,
      lastStepBack: true,
      confirmHint: 'Add the purpose and any notes, then log the request.',
      onStepChange: (step, isLast) => newSubmitBtn.classList.toggle('hidden', !isLast),
    };
    const form = kind === 'marriage' ? createMarriageForm(newMarriageWrap, opts) : createCertStepForm(newMarriageWrap, kind, opts);
    walkInForm = { form, labels: kind === 'marriage' ? MARRIAGE_STEPS.map(s => s.label) : form.labels };
    form.slot.appendChild(newCommonFields);
    newCommonFields.classList.remove('mt-3');
  }

  document.getElementById('new-type').addEventListener('change', (e) => setWalkInForm(e.target.value));

  document.getElementById('new-request-submit').addEventListener('click', async () => {
    const requesterInput = document.getElementById('new-requester');
    const typeInput       = document.getElementById('new-type');
    const dateInput        = document.getElementById('new-date');

    const requester = requesterInput.value.trim();
    const type       = typeInput.value;
    const purpose    = document.getElementById('new-purpose').value.trim();
    const notes      = document.getElementById('new-notes').value.trim();

    [requesterInput, typeInput, dateInput].forEach(clearFieldError);

    let hasError = false;
    if (!requester) { setFieldError(requesterInput, 'Requester name is required.'); hasError = true; }
    if (!type)       { setFieldError(typeInput, 'Please select a certificate type.'); hasError = true; }

    if (hasError) {
      showToast('Please fix the highlighted fields.', true);
      requesterInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    // Step forms: everything on the steps must be filled in first.
    let details;
    if (walkInForm) {
      const unfinished = walkInForm.form.firstUnfinished();
      if (unfinished !== undefined) {
        walkInForm.form.go(unfinished);
        showToast(`Please finish the ${walkInForm.labels[unfinished]} step first.`, true);
        return;
      }
      details = walkInForm.form.collect().details;
    }

    newSubmitBtn.disabled = true;
    try {
      const result = await client.models.CertificateRequest.create({
        requesterName: requester,
        certificateType: type,
        purpose: purpose || undefined,
        notes: notes || undefined,
        details: details ? JSON.stringify(details) : undefined,
        status: 'pending',
      });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));

      closeModal(newRequestModal);
      showToast(`Request logged for ${requester}.`);

      ['new-requester', 'new-purpose', 'new-notes'].forEach(id => {
        document.getElementById(id).value = '';
      });
      document.getElementById('new-type').value = '';
      document.getElementById('new-date').value = '';
      setWalkInForm('');
    } catch (err) {
      console.error('Failed to log request:', err);
      showToast(err.message || "Couldn't log the request.", true);
    } finally {
      newSubmitBtn.disabled = false;
    }
  });

  /* ------------------------------------------
     12. REJECT CONFIRM MODAL
         The reason is required and saved to
         rejectionReason, which the requester
         sees on their My Requests page.
  ------------------------------------------ */
  const rejectReason = document.getElementById('reject-reason');

  function openRejectModal(id) {
    const r = requests.find(x => x.id === id);
    if (!r) return;
    rejectTargetId = id;
    rejectTargetName.textContent = r.requesterName;
    rejectReason.value = '';
    clearFieldError(rejectReason);
    openModal(rejectModal);
  }

  rejectReason.addEventListener('input', () => clearFieldError(rejectReason));

  document.getElementById('reject-submit').addEventListener('click', async () => {
    if (rejectTargetId === null) return;
    const r = requests.find(x => x.id === rejectTargetId);
    const reason = rejectReason.value.trim();
    if (!reason) {
      setFieldError(rejectReason, 'Please give a reason for rejecting this request.');
      rejectReason.focus();
      return;
    }

    try {
      const result = await client.models.CertificateRequest.update({
        id: rejectTargetId,
        status: 'rejected',
        rejectionReason: reason,
      });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
      closeModal(rejectModal);
      const doneMsg = `Request for ${r ? r.requesterName : 'requester'} rejected.`;
      if (r) reportEmail(certEmail(r, 'rejected', reason), r.requesterName, doneMsg); else showToast(doneMsg);
      rejectTargetId = null;
    } catch (err) {
      console.error('Failed to reject request:', err);
      showToast(err.message || "Couldn't reject the request.", true);
    }
  });

  /* ------------------------------------------
     13. VIEW DETAILS MODAL — read-only summary
  ------------------------------------------ */
  const previewKicker = document.getElementById('cert-preview-kicker');
  const previewPrintBtn = document.getElementById('cert-preview-print');
  const previewBackBtn = document.getElementById('cert-preview-back');

  function resetPreviewChrome() {
    previewKicker.textContent = 'Certificate Preview';
    previewBackBtn.classList.remove('hidden');
    previewPrintBtn.classList.add('hidden');
  }

  /* Generate: builds the certificate from the parishioner's data (see
     resolveCertificateData) and shows it as the finished certificate. The
     Generate window is only the way there: it is filled and submitted out of
     sight, and "Back to Edit" in the preview opens it again. If something the
     certificate needs is missing, the window stays open, so it can be filled in. */
  const GENERATE_WINDOW = {
    'Baptismal Certificate':       ['generate-cert-modal', 'cert-generate-submit'],
    'Confirmation Certificate':    ['generate-confirmation-cert-modal', 'confirm-cert-generate-submit'],
    'First Communion Certificate': ['generate-first-communion-cert-modal', 'fc-cert-generate-submit'],
    'Marriage Certificate':        ['generate-marriage-cert-modal', 'marriage-cert-generate-submit'],
    'Death Certificate':           ['generate-death-cert-modal', 'death-cert-generate-submit'],
  };

  /* Who asked, for what, and the reference — at the top of the Generate window, so the
     office knows whose certificate it is when the window opens for a missing detail
     (e.g. Ricardo Villaruel asking for his son Miguel's baptismal certificate). */
  function showRequesterIn(modal, r) {
    const body = modal.querySelector('.modal-body');
    if (!body) return;
    let el = body.querySelector('.gen-requester');
    if (!el) {
      el = document.createElement('div');
      el.className = 'gen-requester so-detail-grid mb-3';
      body.prepend(el);
    }
    const row = (label, value) => `<div><p class="so-detail-label">${escapeHtml(label)}</p><p class="so-detail-value">${escapeHtml(value || '—')}</p></div>`;
    el.innerHTML = [
      row('Requested by', r.requesterName),
      row('Purpose', r.purpose),
      row('Reference', trackingId('certificate', r.id)),
      row('Requested on', formatDate(r.createdAt)),
    ].join('');
  }

  async function openGenerateFor(id, certType) {
    const r = requests.find(x => x.id === id);
    const win = GENERATE_WINDOW[certType] || GENERATE_WINDOW['Baptismal Certificate'];
    if (!r || !win) return;
    const modal = document.getElementById(win[0]);
    resetPreviewChrome();
    modal.style.visibility = 'hidden';
    try {
      if (certType === 'Confirmation Certificate') openGenerateConfirmationCertModal(id);
      else if (certType === 'First Communion Certificate') openGenerateFirstCommunionCertModal(id);
      else if (certType === 'Marriage Certificate') openGenerateMarriageCertModal(id);
      else if (certType === 'Death Certificate') openGenerateDeathCertModal(id);
      else openGenerateCertModal(id);
      showRequesterIn(modal, r);
      await fillGenerateFromRecord(r, { quiet: true });
      const submit = document.getElementById(win[1]);
      submit.click(); // the window's first press goes to its Review step…
      submit.click(); // …the second one generates and opens the preview
    } catch (err) {
      console.error("Couldn't generate the certificate:", err);
      showToast("Couldn't generate the certificate. Please try again.", true);
    } finally {
      modal.style.visibility = ''; // still open (something missing)? now it can be seen
    }
  }

  // "Generate certificate" inside View — only once the request is approved.
  const viewGenerateBtn = document.getElementById('view-generate');
  viewGenerateBtn?.addEventListener('click', () => {
    closeModal(viewModal);
    openGenerateFor(viewGenerateBtn.dataset.id, viewGenerateBtn.dataset.certType);
  });

  function openViewModal(id) {
    const r = requests.find(x => x.id === id);
    if (!r) return;

    const canGenerate = r.status === 'approved' && GENERATABLE_CERT_TYPES.has(r.certificateType);
    viewGenerateBtn?.classList.toggle('hidden', !canGenerate);
    if (viewGenerateBtn) { viewGenerateBtn.dataset.id = r.id; viewGenerateBtn.dataset.certType = r.certificateType; }

    viewName.textContent = r.requesterName;
    viewType.textContent = r.certificateType;
    viewDate.textContent = `${formatDate(r.createdAt)} · Ref. ${trackingId('certificate', r.id)}`;
    viewPurpose.textContent = r.purpose || '—';

    const showReason = r.status === 'rejected' && !!r.rejectionReason;
    document.getElementById('view-rejection-wrap').classList.toggle('hidden', !showReason);
    document.getElementById('view-rejection').textContent = showReason ? r.rejectionReason : '';

    viewStatusBadge.textContent = statusLabel[r.status] || r.status;
    viewStatusBadge.className = `badge ${badgeClass[r.status] || 'badge-gray'}`;

    viewLinkedWrap.classList.toggle('hidden', !r.linkedRecordId);
    const linkedDetail = document.getElementById('view-linked-detail');
    if (linkedDetail) linkedDetail.textContent = '';
    if (r.linkedRecordId) {
      // What the parish already holds for this request, so the office checks it rather than retypes it.
      linkedRecordFor(r).then(rec => {
        if (!rec || viewModal.classList.contains('hidden') || !linkedDetail) return;
        linkedDetail.textContent = [rec.fullName, rec.dateOfEvent ? formatDate(rec.dateOfEvent) : '', rec.officiant ? `Officiant: ${rec.officiant}` : ''].filter(Boolean).join(' · ');
      });
    }

    // The parishioner's details, from the full name down to the certificate's own
    // information, filled in by the system from the request and the parish records.
    renderCertDetails(r);

    openModal(viewModal);
  }

  /* The archive entry a verified request points to (cached; null if it can't be read). */
  const linkedRecordCache = new Map();
  async function linkedRecordFor(r) {
    if (!r.linkedRecordId) return null;
    if (!linkedRecordCache.has(r.linkedRecordId)) {
      linkedRecordCache.set(r.linkedRecordId, client.models.ParishRecord.get({ id: r.linkedRecordId })
        .then(res => res.data || null).catch(() => null));
    }
    return linkedRecordCache.get(r.linkedRecordId);
  }

  /* ------------------------------------------
     What the system already knows about a request.
     resolveCertificateData() gathers it once, and both
     View (shows it) and Generate (fills the certificate
     with it) use it, so they always agree. Sources, in order
     of priority: the request's own answers, the linked
     archive record, the requester's name, the person's other
     requests (parents, sponsors, places), the family directory.
     Keys are the request form's detail keys; 'officiant' is
     added from the register.
  ------------------------------------------ */
  // register: the window's Book / Page / Line boxes, filled from the archive entry (Confirmation has none).
  const GENERATE_FROM_RECORD = {
    'Baptismal Certificate':       { name: ['cert-child-name'], officiant: 'cert-priest', register: ['cert-book-no', 'cert-page', 'cert-line'] },
    'Confirmation Certificate':    { name: ['confirm-cert-name'], officiant: 'confirm-cert-bishop' },
    'First Communion Certificate': { name: ['fc-cert-name'], officiant: 'fc-cert-priest', register: ['fc-cert-book-no', 'fc-cert-page', 'fc-cert-line'] },
    'Marriage Certificate':        { name: ['marriage-cert-groom-name', 'marriage-cert-bride-name'], officiant: 'marriage-cert-priest', register: ['marriage-cert-book-no', 'marriage-cert-page', 'marriage-cert-line'] },
    'Death Certificate':           { name: ['death-cert-name'], officiant: 'death-cert-priest', register: ['death-cert-book-no', 'death-cert-page', 'death-cert-line'] },
  };

  // subject: the detail key(s) naming the person(s) the certificate is about;
  // date / birth: the detail keys the archive record's event date and birthdate fill.
  const CERT_SPEC = {
    'Baptismal Certificate':       { subject: ['baptized-name'],  date: 'baptism-date',       birth: 'birth-date', requesterIsSubject: true },
    'Confirmation Certificate':    { subject: ['confirmed-name'], date: 'confirmation-date',  requesterIsSubject: true },
    'First Communion Certificate': { subject: ['fc-name'],        date: 'fc-communion-date',  requesterIsSubject: true },
    'Marriage Certificate':        { subject: ['groom-name', 'bride-name'], date: 'marriage-date' },
    'Death Certificate':           { subject: ['deceased-name'],  date: 'death-date' },
  };

  // The View window's layout: [section, [[detail key, label, 'date'?], …]].
  const CERT_VIEW_LAYOUT = {
    'Baptismal Certificate': [
      ['Baptized person', [['baptized-name', 'Full name'], ['birth-date', 'Date of birth', 'date'], ['birthplace', 'Place of birth'], ['baptism-date', 'Date of baptism', 'date'], ['officiant', 'Officiant']]],
      ['Family', [['father-name', "Father's name"], ['mother-name', "Mother's name"]]],
      ['Godparents', [['sponsor-1', 'Sponsor 1'], ['sponsor-2', 'Sponsor 2']]],
    ],
    'Confirmation Certificate': [
      ['Confirmand', [['confirmed-name', 'Full name'], ['baptism-date', 'Date of baptism', 'date'], ['confirmation-name', 'Confirmation name'], ['confirmation-date', 'Date of confirmation', 'date'], ['officiant', 'Bishop']]],
      ['Family', [['father-name', "Father's name"], ['mother-name', "Mother's name"]]],
      ['Sponsor', [['sponsor-name', "Sponsor's name"]]],
    ],
    'First Communion Certificate': [
      ['Communicant', [['fc-name', 'Full name'], ['fc-communion-date', 'Date of First Communion', 'date'], ['officiant', 'Officiant']]],
    ],
    'Marriage Certificate': [
      ['Groom', [['groom-name', 'Full name'], ['groom-father', "Father's name"], ['groom-mother', "Mother's maiden name"]]],
      ['Bride', [['bride-name', 'Full name'], ['bride-father', "Father's name"], ['bride-mother', "Mother's maiden name"]]],
      ['Wedding', [['marriage-date', 'Date of marriage', 'date'], ['marriage-place', 'Place of marriage'], ['witness-1', 'Witness 1'], ['witness-2', 'Witness 2'], ['officiant', 'Officiant']]],
    ],
    'Death Certificate': [
      ['Deceased', [['deceased-name', 'Full name'], ['age', 'Age'], ['death-date', 'Date of death', 'date'], ['place-of-death', 'Place of death']]],
      ['Burial', [['burial-date', 'Date of burial', 'date'], ['burial-place', 'Place of burial']]],
    ],
  };

  /* Request-form key → Generate field, and which of those fields are name groups, per type
     (the tables are declared with each Generate window below). */
  const generateDetailMaps = () => ({
    'Baptismal Certificate':       [requestDetailsToCertField, certNameFieldIds],
    'Confirmation Certificate':    [requestDetailsToConfirmationCertField, confirmationCertNameFieldIds],
    'First Communion Certificate': [requestDetailsToFirstCommunionCertField, firstCommunionCertNameFieldIds],
    'Marriage Certificate':        [requestDetailsToMarriageCertField, marriageCertNameFieldIds],
    'Death Certificate':           [requestDetailsToDeathCertField, deathCertNameFieldIds],
  });

  const nameKey = (n) => {
    const clean = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
    return n && clean(n.firstName) && clean(n.lastName) ? `${clean(n.firstName)}|${clean(n.lastName)}` : '';
  };
  const SUBJECT_KEYS = ['baptized-name', 'confirmed-name', 'fc-name', 'deceased-name', 'groom-name'];
  const parseDetails = (q) => { try { return q.details ? JSON.parse(q.details) : {}; } catch { return {}; } };
  const isFieldEmpty = (fid, nameIds) => {
    if (nameIds.includes(fid)) return isNameEmpty(readNameFields(fid));
    const el = document.getElementById(fid);
    return !!el && !el.value;
  };

  async function resolveCertificateData(r) {
    const spec = CERT_SPEC[r.certificateType];
    const maps = generateDetailMaps()[r.certificateType];
    if (!spec || !maps) return {};
    const [mapping, nameIds] = maps;
    const isName = (k) => nameIds.includes(mapping[k]);
    const data = {};

    // First value wins; empty values and keys this certificate doesn't use are ignored.
    const put = (k, v) => {
      if ((!(k in mapping) && k !== 'officiant') || data[k] !== undefined) return;
      if (isName(k)) {
        if (typeof v === 'string') v = v.trim() ? splitFullName(v) : null;
        else if (v && typeof v === 'object' && v.firstName && !v.middleName && !v.lastName) v = splitFullName(v.firstName);
        if (!v || typeof v !== 'object' || isNameEmpty(v)) return;
      } else {
        if (typeof v === 'number') v = String(v);
        if (typeof v !== 'string' || !v.trim()) return;
      }
      data[k] = v;
    };

    // 1. The request's own answers.
    const own = parseDetails(r);
    Object.entries(own).forEach(([k, v]) => put(k, v));

    // 2. The archive entry it was verified against (or the copy saved on the request).
    const rec = (await linkedRecordFor(r)) || (own['Record Name'] ? {
      fullName: own['Record Name'], dateOfEvent: own['Record Event Date'], officiant: own['Record Officiant'],
    } : null);
    if (rec) {
      // Marriage entries read "Groom & Bride"; the others are one name.
      const names = String(rec.fullName || '').split('&').map(s => s.trim()).filter(Boolean);
      spec.subject.forEach((k, i) => put(k, spec.subject.length > 1 ? names[i] : rec.fullName));
      put(spec.date, rec.dateOfEvent);
      if (spec.birth) put(spec.birth, rec.birthdate);
      put('officiant', rec.officiant);

      // The rest of what the register holds. A request made through "Verify your details"
      // carries none of it (the parishioner only typed name and dates), so without this
      // the parents, godparents and place stayed blank on Generate and in View.
      // JSON fields come back as text, sometimes encoded twice; a plain name ("Ricardo Villaruel") stays as it is.
      const json = (v) => {
        for (let i = 0; i < 2 && typeof v === 'string' && /^\s*[[{"]/.test(v); i++) {
          try { v = JSON.parse(v); } catch { break; }
        }
        return v;
      };
      put('father-name', json(rec.fatherName));
      put('mother-name', json(rec.motherName));
      put('birthplace', rec.birthplace);
      const sponsorList = json(rec.sponsors);
      const sponsors = (Array.isArray(sponsorList) ? sponsorList : []).map(s => (s && typeof s === 'object' && 'name' in s ? s.name : s));
      if (r.certificateType === 'Marriage Certificate') {
        put('witness-1', sponsors[0]); put('witness-2', sponsors[1]);
        put('marriage-place', rec.placeOfEvent);
      } else if (r.certificateType === 'Confirmation Certificate') {
        put('sponsor-name', sponsors[0]);
      } else if (r.certificateType === 'Death Certificate') {
        put('place-of-death', rec.placeOfEvent);
      } else {
        put('sponsor-1', sponsors[0]); put('sponsor-2', sponsors[1]);
      }
      // Book / Page / Line aren't request fields, so they ride beside the details.
      if (rec.bookNo || rec.pageNo || rec.lineNo) data.register = [rec.bookNo, rec.pageNo, rec.lineNo];
    }

    // 3. Still no name: the requester's own.
    if (spec.requesterIsSubject) put(spec.subject[0], r.requesterName);

    // 4. The same person's other requests (parents, sponsors, places), newest first.
    const subjectKey = nameKey(data[spec.subject[0]]);
    requests
      .filter(o => o.id !== r.id && o.details && (
        (r.linkedRecordId && o.linkedRecordId === r.linkedRecordId) ||
        (subjectKey && SUBJECT_KEYS.some(k => nameKey(parseDetails(o)[k]) === subjectKey))))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .forEach(o => Object.entries(parseDetails(o)).forEach(([k, v]) => put(k, v)));

    // 5. The family directory: parents, birthdate and birthplace of people it knows.
    const person = data[spec.subject[0]] && lookupPerson(formatFullName(data[spec.subject[0]]));
    if (person) {
      put('father-name', person.father); put('mother-name', person.mother);
      put('birth-date', person.birthdate); put('birthplace', person.birthplace);
    }
    return data;
  }

  /* View: the request's details, filled in by the system. */
  function renderCertDetails(r) {
    const box = document.getElementById('view-cert-details');
    const layout = CERT_VIEW_LAYOUT[r.certificateType];
    if (!layout) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="text-xs text-gray-400 mt-3">Loading details from the parish records…</p>';
    resolveCertificateData(r).then(data => {
      if (viewModal.classList.contains('hidden') || viewGenerateBtn?.dataset.id !== r.id) return; // moved on
      const show = (v, kind) => (!v ? '' : typeof v === 'object' ? formatFullName(v) : kind === 'date' ? longDate(v) : String(v));
      box.innerHTML = layout.map(([title, rows]) => `
        <div class="mt-4">
          <p class="so-detail-label" style="font-weight:700;letter-spacing:.04em;text-transform:uppercase;">${escapeHtml(title)}</p>
          <div class="so-detail-grid mt-2">${rows.map(([key, label, kind]) => {
            const text = show(data[key], kind);
            return `<div><p class="so-detail-label">${escapeHtml(label)}</p><p class="so-detail-value">${text ? escapeHtml(text) : '<span class="text-gray-400">—</span>'}</p></div>`;
          }).join('')}</div>
        </div>`).join('');
    }).catch(err => {
      console.error("Couldn't load the request details:", err);
      box.innerHTML = '<p class="text-xs text-red-500 mt-3">Couldn’t load the details from the parish records.</p>';
    });
  }

  /* Generate: puts the same data into the certificate's boxes (only empty ones,
     so nothing already typed is overwritten). Returns how many it filled. */
  function fillEmptyFromDetails(mapping, details, nameIds) {
    let filled = 0;
    Object.entries(mapping).forEach(([detailKey, fid]) => {
      const value = details[detailKey];
      if (!value || !isFieldEmpty(fid, nameIds)) return;
      if (nameIds.includes(fid)) setNameFields(fid, value);
      else document.getElementById(fid).value = value;
      filled++;
    });
    return filled;
  }

  async function fillGenerateFromRecord(r, { quiet = false } = {}) {
    const map = GENERATE_FROM_RECORD[r.certificateType];
    if (!map) return;
    const [mapping, nameIds] = generateDetailMaps()[r.certificateType];

    // A name that arrived as one string ("Maria Elena Cruz Villaruel" in the first box)
    // is split into first / middle / last / extension.
    nameIds.forEach(fid => {
      const n = readNameFields(fid);
      if (n.firstName && !n.middleName && !n.lastName) setNameFields(fid, splitFullName(n.firstName));
    });

    const data = await resolveCertificateData(r);
    let filled = fillEmptyFromDetails(mapping, data, nameIds);
    // Whoever signed the register entry is the officiant; replaces the office's default.
    const officiantEl = document.getElementById(map.officiant);
    if (officiantEl && data.officiant) { officiantEl.value = data.officiant; filled++; }
    // Book / Page / Line from the register, only into empty boxes.
    (map.register || []).forEach((fid, i) => {
      const el = document.getElementById(fid);
      const value = data.register?.[i];
      if (el && !el.value && value) { el.value = value; filled++; }
    });

    if (filled && !quiet) showToast('Form filled in from the parish records — please check it before generating.');
  }

  /* ------------------------------------------
     Shared helpers for every "Generate Certificate"
     modal below. Each modal mixes plain fields (dates,
     places, Bk./Page/Line) with name-group fields
     (first/middle/last/extension in 4 separate boxes) —
     nameFieldIds lists which field ids in that modal are
     name groups so the same clear/prefill/collect logic
     works for all five certificate types.
  ------------------------------------------ */
  function clearCertFields(fieldIds, nameFieldIds) {
    fieldIds.forEach(fid => {
      if (nameFieldIds.includes(fid)) { setNameFields(fid, null); return; }
      const el = document.getElementById(fid);
      if (el) el.value = '';
    });
  }

  function prefillCertFieldsFromDetails(mapping, details, nameFieldIds) {
    Object.entries(mapping).forEach(([detailKey, certFieldId]) => {
      const value = details[detailKey];
      if (!value) return;
      if (nameFieldIds.includes(certFieldId)) { setNameFields(certFieldId, value); return; }
      const el = document.getElementById(certFieldId);
      if (el) el.value = value;
    });
  }

  /* --- Certificate Preview: its own screen here, not a new browser tab ---
     "Generate & Preview" stashes the draft in sessionStorage (as before) and
     shows the print page in a frame beside the sidebar. That page's own
     toolbar (Save as Official Copy, Print) works unchanged; its "Back to
     Record Requests" link is hidden since we're already here. "Back to Edit"
     reopens the same Generate window with every field still filled in. */
  const previewScreen = document.getElementById('cert-preview-screen');
  let previewFrame    = document.getElementById('cert-preview-frame');
  const previewLoading = document.getElementById('cert-preview-loading');
  let previewFromModal = null;

  /* Each preview gets a brand-new frame, loaded only after the browser history has settled.
     Closing the Generate window steps history back once (admin-page-view.js). A reused
     frame's page loads are history entries too, so that step used to take the frame back
     to the previous certificate (a Confirmation showing the last Baptism). A new frame's
     first page adds no history entry, and waiting for the step means it can't undo the load. */
  function onPreviewLoaded(frame) {
    if (frame !== previewFrame) return; // an older frame finishing late
    try {
      // Same site, so we can tidy the embedded page: no "Back to Record Requests" inside the frame.
      frame.contentDocument?.querySelector('.toolbar-back')?.remove();
    } catch { /* not reachable — leave it as is */ }
    previewLoading.classList.add('hidden');
    frame.classList.remove('is-loading');
  }

  function loadPreviewFrame(url) {
    const frame = document.createElement('iframe');
    frame.id = 'cert-preview-frame';
    frame.className = 'cert-preview-frame';
    frame.title = 'Certificate preview';
    if (url) {
      frame.classList.add('is-loading');
      frame.addEventListener('load', () => onPreviewLoaded(frame));
      frame.src = url;
    }
    previewFrame.replaceWith(frame);
    previewFrame = frame;
  }

  /** Runs fn once the history step from closing the Generate window is done (or soon, if there is none). */
  function afterHistoryStep(fn) {
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      window.removeEventListener('popstate', run);
      fn();
    };
    window.addEventListener('popstate', run);
    setTimeout(run, 400);
  }

  let previewToken = 0;
  function openCertPreview({ page, modal, title }) {
    previewFromModal = modal;
    closeModal(modal);
    const src = `${page}?preview=${Date.now()}`; // fresh load every time
    const token = ++previewToken;
    document.getElementById('cert-preview-title').textContent = title;
    document.getElementById('cert-preview-newtab').href = src;
    previewLoading.classList.remove('hidden');
    loadPreviewFrame(''); // clear the last certificate right away
    afterHistoryStep(() => { if (token === previewToken) loadPreviewFrame(src); });
    previewScreen.classList.remove('hidden');
    previewScreen.classList.remove('view-enter');
    void previewScreen.offsetWidth;
    previewScreen.classList.add('view-enter');
    document.body.classList.add('cert-preview-open');
    document.getElementById('cert-preview-title').focus({ preventScroll: true });
  }

  function closeCertPreview({ backToEdit = false } = {}) {
    if (previewScreen.classList.contains('hidden')) return;
    previewScreen.classList.add('hidden');
    document.body.classList.remove('cert-preview-open');
    previewToken++; // a preview still waiting to load is dropped
    loadPreviewFrame('');
    resetPreviewChrome();
    if (backToEdit && previewFromModal) openModal(previewFromModal);
    previewFromModal = null;
  }

  document.getElementById('cert-preview-back').addEventListener('click', () => closeCertPreview({ backToEdit: true }));
  document.getElementById('cert-preview-done').addEventListener('click', () => closeCertPreview());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !previewScreen.classList.contains('hidden')) closeCertPreview();
  });

  /** "Marriage Certificate — Juan Santos & Ana Reyes" style title for the preview bar. */
  const previewTitle = (type, ...nameFieldIds) => {
    const names = nameFieldIds.map(id => formatFullName(readNameFields(id))).filter(Boolean);
    return names.length ? `${type} — ${names.join(' & ')}` : type;
  };

  function collectCertFieldsData(fieldIds, nameFieldIds) {
    const data = {};
    fieldIds.forEach(fid => {
      data[fid] = nameFieldIds.includes(fid) ? readNameFields(fid) : document.getElementById(fid).value.trim();
    });
    return data;
  }

  /* ------------------------------------------
     14. GENERATE BAPTISMAL CERTIFICATE MODAL
         The CertificateRequest model only tracks
         requester/purpose/status, so the rest of
         the certificate's content (parents, sponsors,
         Bk/Page/Line, etc.) is entered here each time
         rather than stored — there's no backend field
         for it. Submitting stashes the filled-in data
         in sessionStorage and opens the print-ready
         certificate in a new tab.
  ------------------------------------------ */
  const CERT_STORAGE_KEY = 'sacradigit_baptismal_cert_draft';
  const certFieldIds = [
    'cert-child-name', 'cert-father-name', 'cert-mother-name', 'cert-birthplace',
    'cert-birth-date', 'cert-baptism-date', 'cert-priest',
    'cert-sponsor-1', 'cert-sponsor-2', 'cert-book-no', 'cert-page', 'cert-line', 'cert-dated',
  ];
  const certNameFieldIds = ['cert-child-name', 'cert-father-name', 'cert-mother-name', 'cert-sponsor-1', 'cert-sponsor-2'];

  let generateCertTargetId = null;

  // Maps the fields collected on the parishioner's request form
  // (user-request-certificate.js, Baptismal Certificate) to this
  // modal's matching print-output field — so whatever the requester
  // already told us doesn't have to be retyped here. Bk./Page/Line,
  // the officiating priest, and the issue date aren't collected from
  // the requester, since those come from the parish register.
  const requestDetailsToCertField = {
    'baptized-name': 'cert-child-name',
    'birth-date':    'cert-birth-date',
    'birthplace':    'cert-birthplace',
    'baptism-date':  'cert-baptism-date',
    'father-name':   'cert-father-name',
    'mother-name':   'cert-mother-name',
    'sponsor-1':     'cert-sponsor-1',
    'sponsor-2':     'cert-sponsor-2',
  };

  function openGenerateCertModal(id) {
    const r = requests.find(x => x.id === id);
    if (!r) return;

    generateCertTargetId = id;
    clearCertFields(certFieldIds, certNameFieldIds);

    let details = {};
    if (r.details) {
      try { details = JSON.parse(r.details); } catch { details = {}; }
    }
    prefillCertFieldsFromDetails(requestDetailsToCertField, details, certNameFieldIds);

    document.getElementById('cert-priest').value = 'Fredrick Edward C. Simon';
    document.getElementById('cert-dated').value = localISO();

    openModal(generateCertModal);
  }

  document.getElementById('cert-generate-submit').addEventListener('click', () => {
    if (!nameFieldsFilled('cert-child-name')) {
      showToast('Please enter the full name of the baptized person.', true);
      document.getElementById('cert-child-name-first').focus();
      return;
    }

    const data = { requestId: generateCertTargetId, ...collectCertFieldsData(certFieldIds, certNameFieldIds) };

    try {
      sessionStorage.setItem(CERT_STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.error('Failed to stash certificate draft:', err);
      showToast("Couldn't prepare the certificate preview.", true);
      return;
    }

    openCertPreview({ page: 'baptismal-certificate-print.html', modal: generateCertModal, title: previewTitle('Baptismal Certificate', 'cert-child-name') });
  });

  /* ------------------------------------------
     15. GENERATE CONFIRMATION CERTIFICATE MODAL
         Same pattern as the Baptismal Certificate
         flow above — the rest of the certificate's
         content isn't stored on the model, so it's
         entered here each time, pre-filled from
         whatever the requester already submitted.
  ------------------------------------------ */
  const CONFIRMATION_CERT_STORAGE_KEY = 'sacradigit_confirmation_cert_draft';
  const confirmationCertFieldIds = [
    'confirm-cert-name', 'confirm-cert-father-name', 'confirm-cert-mother-name',
    'confirm-cert-baptism-date', 'confirm-cert-baptism-church', 'confirm-cert-received-name',
    'confirm-cert-date', 'confirm-cert-bishop', 'confirm-cert-sponsor', 'confirm-cert-dated',
  ];
  const confirmationCertNameFieldIds = ['confirm-cert-name', 'confirm-cert-father-name', 'confirm-cert-mother-name', 'confirm-cert-sponsor'];

  let generateConfirmationCertTargetId = null;

  // Maps the fields collected on the parishioner's request form
  // (user-request-certificate.js, Confirmation Certificate) to this
  // modal's matching print-output field. The confirming bishop and
  // the certificate's issue date aren't collected from the requester,
  // since those come from the parish register.
  const requestDetailsToConfirmationCertField = {
    'confirmed-name':    'confirm-cert-name',
    'father-name':       'confirm-cert-father-name',
    'mother-name':       'confirm-cert-mother-name',
    'baptism-date':      'confirm-cert-baptism-date',
    'baptism-church':    'confirm-cert-baptism-church',
    'confirmation-name': 'confirm-cert-received-name',
    'confirmation-date': 'confirm-cert-date',
    'sponsor-name':      'confirm-cert-sponsor',
  };

  function openGenerateConfirmationCertModal(id) {
    const r = requests.find(x => x.id === id);
    if (!r) return;

    generateConfirmationCertTargetId = id;
    clearCertFields(confirmationCertFieldIds, confirmationCertNameFieldIds);

    let details = {};
    if (r.details) {
      try { details = JSON.parse(r.details); } catch { details = {}; }
    }
    prefillCertFieldsFromDetails(requestDetailsToConfirmationCertField, details, confirmationCertNameFieldIds);

    document.getElementById('confirm-cert-bishop').value = document.getElementById('confirm-cert-bishop').value || 'Honesto F. Ongtioco';
    document.getElementById('confirm-cert-dated').value = localISO();

    openModal(generateConfirmationCertModal);
  }

  document.getElementById('confirm-cert-generate-submit').addEventListener('click', () => {
    if (!nameFieldsFilled('confirm-cert-name')) {
      showToast('Please enter the full name of the confirmand.', true);
      document.getElementById('confirm-cert-name-first').focus();
      return;
    }

    const data = { requestId: generateConfirmationCertTargetId, ...collectCertFieldsData(confirmationCertFieldIds, confirmationCertNameFieldIds) };

    try {
      sessionStorage.setItem(CONFIRMATION_CERT_STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.error('Failed to stash certificate draft:', err);
      showToast("Couldn't prepare the certificate preview.", true);
      return;
    }

    openCertPreview({ page: 'confirmation-certificate-print.html', modal: generateConfirmationCertModal, title: previewTitle('Confirmation Certificate', 'confirm-cert-name') });
  });

  /* ------------------------------------------
     16. GENERATE FIRST COMMUNION CERTIFICATE MODAL
         Same pattern as the two flows above. Catechist,
         Officiating Priest, Book/Page/Line, and the issue
         date come from the parish register, not the
         requester — Purpose is pulled from the request's
         own purpose field rather than asked twice.
  ------------------------------------------ */
  const FIRST_COMMUNION_CERT_STORAGE_KEY = 'sacradigit_first_communion_cert_draft';
  const firstCommunionCertFieldIds = [
    'fc-cert-name', 'fc-cert-communion-date', 'fc-cert-catechist', 'fc-cert-priest',
    'fc-cert-book-no', 'fc-cert-page', 'fc-cert-line', 'fc-cert-purpose', 'fc-cert-dated',
  ];
  const firstCommunionCertNameFieldIds = ['fc-cert-name'];

  let generateFirstCommunionCertTargetId = null;

  // Maps the fields collected on the parishioner's request form
  // (user-request-certificate.js, First Communion Certificate) to
  // this modal's matching print-output field.
  const requestDetailsToFirstCommunionCertField = {
    'fc-name':           'fc-cert-name',
    'fc-communion-date': 'fc-cert-communion-date',
  };

  function openGenerateFirstCommunionCertModal(id) {
    const r = requests.find(x => x.id === id);
    if (!r) return;

    generateFirstCommunionCertTargetId = id;
    clearCertFields(firstCommunionCertFieldIds, firstCommunionCertNameFieldIds);

    let details = {};
    if (r.details) {
      try { details = JSON.parse(r.details); } catch { details = {}; }
    }
    prefillCertFieldsFromDetails(requestDetailsToFirstCommunionCertField, details, firstCommunionCertNameFieldIds);

    document.getElementById('fc-cert-priest').value = 'Fredrick Edward C. Simon';
    document.getElementById('fc-cert-purpose').value = r.purpose || '';
    document.getElementById('fc-cert-dated').value = localISO();

    openModal(generateFirstCommunionCertModal);
  }

  document.getElementById('fc-cert-generate-submit').addEventListener('click', () => {
    if (!nameFieldsFilled('fc-cert-name')) {
      showToast('Please enter the full name of the communicant.', true);
      document.getElementById('fc-cert-name-first').focus();
      return;
    }

    const data = { requestId: generateFirstCommunionCertTargetId, ...collectCertFieldsData(firstCommunionCertFieldIds, firstCommunionCertNameFieldIds) };

    try {
      sessionStorage.setItem(FIRST_COMMUNION_CERT_STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.error('Failed to stash certificate draft:', err);
      showToast("Couldn't prepare the certificate preview.", true);
      return;
    }

    openCertPreview({ page: 'first-communion-certificate-print.html', modal: generateFirstCommunionCertModal, title: previewTitle('First Communion Certificate', 'fc-cert-name') });
  });

  /* ------------------------------------------
     17. GENERATE MARRIAGE CERTIFICATE MODAL
         Same pattern as the flows above — a streamlined
         parish-style certificate (not the full PSA civil
         registrar form). Officiating priest, Bk./Page/Line,
         and the issue date come from the parish register,
         not the requester.
  ------------------------------------------ */
  const MARRIAGE_CERT_STORAGE_KEY = 'sacradigit_marriage_cert_draft';
  const marriageCertFieldIds = [
    'marriage-cert-groom-name', 'marriage-cert-bride-name',
    'marriage-cert-groom-father', 'marriage-cert-groom-mother',
    'marriage-cert-bride-father', 'marriage-cert-bride-mother',
    'marriage-cert-marriage-date', 'marriage-cert-marriage-place',
    'marriage-cert-witness-1', 'marriage-cert-witness-2', 'marriage-cert-priest',
    'marriage-cert-book-no', 'marriage-cert-page', 'marriage-cert-line', 'marriage-cert-dated',
  ];
  const marriageCertNameFieldIds = [
    'marriage-cert-groom-name', 'marriage-cert-bride-name',
    'marriage-cert-groom-father', 'marriage-cert-groom-mother',
    'marriage-cert-bride-father', 'marriage-cert-bride-mother',
    'marriage-cert-witness-1', 'marriage-cert-witness-2',
  ];

  let generateMarriageCertTargetId = null;

  // Maps the fields collected on the parishioner's request form
  // (user-request-certificate.js, Marriage Certificate) to this
  // modal's matching print-output field.
  const requestDetailsToMarriageCertField = {
    'groom-name':     'marriage-cert-groom-name',
    'bride-name':     'marriage-cert-bride-name',
    'groom-father':   'marriage-cert-groom-father',
    'groom-mother':   'marriage-cert-groom-mother',
    'bride-father':   'marriage-cert-bride-father',
    'bride-mother':   'marriage-cert-bride-mother',
    'marriage-date':  'marriage-cert-marriage-date',
    'marriage-place': 'marriage-cert-marriage-place',
    'witness-1':      'marriage-cert-witness-1',
    'witness-2':      'marriage-cert-witness-2',
  };

  function openGenerateMarriageCertModal(id) {
    const r = requests.find(x => x.id === id);
    if (!r) return;

    generateMarriageCertTargetId = id;
    clearCertFields(marriageCertFieldIds, marriageCertNameFieldIds);

    let details = {};
    if (r.details) {
      try { details = JSON.parse(r.details); } catch { details = {}; }
    }
    prefillCertFieldsFromDetails(requestDetailsToMarriageCertField, details, marriageCertNameFieldIds);

    document.getElementById('marriage-cert-priest').value = 'Fredrick Edward C. Simon';
    document.getElementById('marriage-cert-dated').value = localISO();

    openModal(generateMarriageCertModal);
  }

  document.getElementById('marriage-cert-generate-submit').addEventListener('click', () => {
    const groomFilled = nameFieldsFilled('marriage-cert-groom-name');
    const brideFilled = nameFieldsFilled('marriage-cert-bride-name');
    if (!groomFilled || !brideFilled) {
      showToast("Please enter both the groom's and bride's full names.", true);
      document.getElementById(groomFilled ? 'marriage-cert-bride-name-first' : 'marriage-cert-groom-name-first').focus();
      return;
    }

    const data = { requestId: generateMarriageCertTargetId, ...collectCertFieldsData(marriageCertFieldIds, marriageCertNameFieldIds) };

    try {
      sessionStorage.setItem(MARRIAGE_CERT_STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.error('Failed to stash certificate draft:', err);
      showToast("Couldn't prepare the certificate preview.", true);
      return;
    }

    openCertPreview({ page: 'marriage-certificate-print.html', modal: generateMarriageCertModal, title: previewTitle('Marriage Certificate', 'marriage-cert-groom-name', 'marriage-cert-bride-name') });
  });

  /* ------------------------------------------
     SECTION 18 — Death Certificate generation
     Same pattern as the flows above. No physical
     template was supplied for this cert type, so the
     print output (death-certificate-print.html) is
     designed in the existing blue-ink cursive style
     shared with the Baptismal/Confirmation certificates.
     Officiating priest, Bk./Page/Line, and the issue
     date come from the parish register, not the requester.
  ------------------------------------------ */
  const DEATH_CERT_STORAGE_KEY = 'sacradigit_death_cert_draft';
  const deathCertFieldIds = [
    'death-cert-name', 'death-cert-age', 'death-cert-death-date', 'death-cert-place-of-death',
    'death-cert-burial-date', 'death-cert-burial-place', 'death-cert-priest',
    'death-cert-book-no', 'death-cert-page', 'death-cert-line', 'death-cert-dated',
  ];
  const deathCertNameFieldIds = ['death-cert-name'];

  let generateDeathCertTargetId = null;

  // Maps the fields collected on the parishioner's request form
  // (user-request-certificate.js, Death Certificate) to this
  // modal's matching print-output field. "requester-rel" is
  // intake-only (helps the office verify the request) and isn't
  // printed on the certificate, so it's deliberately left out.
  const requestDetailsToDeathCertField = {
    'deceased-name':   'death-cert-name',
    'age':             'death-cert-age',
    'death-date':      'death-cert-death-date',
    'place-of-death':  'death-cert-place-of-death',
    'burial-date':     'death-cert-burial-date',
    'burial-place':    'death-cert-burial-place',
  };

  function openGenerateDeathCertModal(id) {
    const r = requests.find(x => x.id === id);
    if (!r) return;

    generateDeathCertTargetId = id;
    clearCertFields(deathCertFieldIds, deathCertNameFieldIds);

    let details = {};
    if (r.details) {
      try { details = JSON.parse(r.details); } catch { details = {}; }
    }
    prefillCertFieldsFromDetails(requestDetailsToDeathCertField, details, deathCertNameFieldIds);

    document.getElementById('death-cert-priest').value = 'Fredrick Edward C. Simon';
    document.getElementById('death-cert-dated').value = localISO();

    openModal(generateDeathCertModal);
  }

  document.getElementById('death-cert-generate-submit').addEventListener('click', () => {
    if (!nameFieldsFilled('death-cert-name')) {
      showToast('Please enter the full name of the deceased.', true);
      document.getElementById('death-cert-name-first').focus();
      return;
    }

    const data = { requestId: generateDeathCertTargetId, ...collectCertFieldsData(deathCertFieldIds, deathCertNameFieldIds) };

    try {
      sessionStorage.setItem(DEATH_CERT_STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.error('Failed to stash certificate draft:', err);
      showToast("Couldn't prepare the certificate preview.", true);
      return;
    }

    openCertPreview({ page: 'death-certificate-print.html', modal: generateDeathCertModal, title: previewTitle('Death Certificate', 'death-cert-name') });
  });

  /* ------------------------------------------
     Generate Certificate pages — same flow as the
     parishioner's Request a Certificate: the five
     Generate windows open as a page (.gen-page in
     record-requests.css), the fields read as a
     table, and "Review" shows everything as a
     read-only table before "Generate & Preview".
     Built from each window's own fields, so the
     five Generate handlers above are unchanged.
  ------------------------------------------ */
  const GENERATE_PAGES = [
    ['generate-cert-modal', 'cert-generate-submit'],
    ['generate-confirmation-cert-modal', 'confirm-cert-generate-submit'],
    ['generate-first-communion-cert-modal', 'fc-cert-generate-submit'],
    ['generate-marriage-cert-modal', 'marriage-cert-generate-submit'],
    ['generate-death-cert-modal', 'death-cert-generate-submit'],
  ];

  const longDate = (iso) => {
    const d = new Date(`${iso}T00:00:00`);
    return isNaN(d) ? iso : d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  };

  /* Reads the window's field grid into [section, [[label, value], …]] — headings
     (.cert-form-group) start a new section; name boxes are joined into one name. */
  function reviewSections(grid, fallbackTitle) {
    const sections = [];
    let current = null;
    const startSection = (title) => { current = [title, []]; sections.push(current); };
    for (const row of grid.children) {
      if (row.classList.contains('cert-form-group')) { startSection(row.textContent.trim()); continue; }
      const label = row.querySelector('label, .form-label')?.textContent.trim();
      if (!label) continue;
      let value;
      const nameRow = row.querySelector('.name-field-row');
      if (nameRow) {
        value = [...nameRow.querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean).join(' ');
      } else {
        const field = row.querySelector('input, select, textarea');
        if (!field) continue;
        value = field.tagName === 'SELECT' ? (field.selectedOptions[0]?.textContent || '') : field.value.trim();
        if (value && field.type === 'date') value = longDate(value);
      }
      if (!current) startSection(fallbackTitle);
      current[1].push([label, value]);
    }
    return sections;
  }

  GENERATE_PAGES.forEach(([modalId, submitId]) => {
    const modal = document.getElementById(modalId);
    const submitBtn = document.getElementById(submitId);
    if (!modal || !submitBtn) return;
    const body = modal.querySelector('.modal-body');
    const grid = body.querySelector(':scope > .grid');
    const intro = body.querySelector(':scope > p');
    const footer = modal.querySelector('.modal-footer');
    const cancelBtn = footer.querySelector('[data-close-modal]');
    const title = modal.querySelector('.modal-title').textContent.replace(/^Generate\s+/, '');

    const review = document.createElement('div');
    review.className = 'gen-review hidden';
    review.innerHTML = `
      <p class="gen-review-intro">Check everything below before generating. Anything marked — was left blank.</p>
      <div class="confirm-table-wrap"><table class="confirm-table"></table></div>`;
    body.appendChild(review);

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn-secondary gen-back hidden';
    backBtn.innerHTML = '<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/></svg> Back to Edit';
    footer.prepend(backBtn);

    let reviewing = false;
    function setMode(toReview) {
      reviewing = toReview;
      grid.classList.toggle('hidden', toReview);
      intro?.classList.toggle('hidden', toReview);
      review.classList.toggle('hidden', !toReview);
      backBtn.classList.toggle('hidden', !toReview);
      cancelBtn?.classList.toggle('hidden', toReview);
      submitBtn.textContent = toReview ? 'Generate & Preview' : 'Review';
      body.scrollTop = 0;
    }

    function showReview() {
      review.querySelector('table').innerHTML = reviewSections(grid, title).map(([section, rows]) => `
        <tbody>
          <tr class="confirm-section"><th colspan="2" scope="colgroup">${escapeHtml(section)}</th></tr>
          ${rows.map(([label, value]) => `<tr><th scope="row">${escapeHtml(label)}</th><td>${value ? escapeHtml(value) : '<span class="gen-empty">—</span>'}</td></tr>`).join('')}
        </tbody>`).join('');
      setMode(true);
    }

    // "Review" first; in review, the button lets the original Generate handler run.
    submitBtn.addEventListener('click', (e) => {
      if (!reviewing) { e.stopImmediatePropagation(); showReview(); return; }
      // Back to the fields first, so if a required name is missing the
      // original handler's message and focus land on a visible field.
      setMode(false);
    }, true);
    backBtn.addEventListener('click', () => setMode(false));

    // Every time the page opens (fresh, or "Back to Edit" from the preview): start on the fields.
    new MutationObserver(() => { if (!modal.classList.contains('hidden')) setMode(false); })
      .observe(modal, { attributes: true, attributeFilter: ['class'] });
    setMode(false);
  });

  /* ------------------------------------------
     Autofill from mock_data (MockParishioner table).
     Type a name on a certificate form and the person's
     details and family tree fill in. Only empty fields are
     filled; see shared/js/mock-autofill.js.
  ------------------------------------------ */
  // "record" is the register entry the form is about; its details (sponsors, priest, Book/Page/Line, ...) fill in too.
  attachMockAutofill({
    name: 'cert-child-name', birth: true, record: 'baptism',
    fill: {
      father: 'cert-father-name', mother: 'cert-mother-name', birthDate: 'cert-birth-date', birthPlace: 'cert-birthplace', baptismDate: 'cert-baptism-date',
      sponsor1: 'cert-sponsor-1', sponsor2: 'cert-sponsor-2', officiant: 'cert-priest', bookNo: 'cert-book-no', page: 'cert-page', line: 'cert-line',
    },
  });
  attachMockAutofill({
    name: 'confirm-cert-name', birth: true, record: 'confirmation',
    fill: {
      father: 'confirm-cert-father-name', mother: 'confirm-cert-mother-name', baptismDate: 'confirm-cert-baptism-date', baptismChurch: 'confirm-cert-baptism-church',
      confirmationName: 'confirm-cert-received-name', confirmationDate: 'confirm-cert-date', confirmSponsor: 'confirm-cert-sponsor', officiant: 'confirm-cert-bishop',
    },
  });
  attachMockAutofill({
    name: 'fc-cert-name', birth: true, record: 'first-communion',
    fill: { communionDate: 'fc-cert-communion-date', officiant: 'fc-cert-priest', bookNo: 'fc-cert-book-no', page: 'fc-cert-page', line: 'fc-cert-line' },
  });
  attachMockAutofill({
    name: 'marriage-cert-groom-name', birth: true, record: 'marriage',
    fill: {
      father: 'marriage-cert-groom-father', mother: 'marriage-cert-groom-mother', marriageDate: 'marriage-cert-marriage-date', marriagePlace: 'marriage-cert-marriage-place',
      witness1: 'marriage-cert-witness-1', witness2: 'marriage-cert-witness-2', officiant: 'marriage-cert-priest', bookNo: 'marriage-cert-book-no', page: 'marriage-cert-page', line: 'marriage-cert-line',
    },
    spouse: { name: 'marriage-cert-bride-name', birth: true, fill: { father: 'marriage-cert-bride-father', mother: 'marriage-cert-bride-mother' } },
  });
  attachMockAutofill({
    name: 'marriage-cert-bride-name', birth: true, record: 'marriage',
    fill: {
      father: 'marriage-cert-bride-father', mother: 'marriage-cert-bride-mother', marriageDate: 'marriage-cert-marriage-date', marriagePlace: 'marriage-cert-marriage-place',
      witness1: 'marriage-cert-witness-1', witness2: 'marriage-cert-witness-2', officiant: 'marriage-cert-priest', bookNo: 'marriage-cert-book-no', page: 'marriage-cert-page', line: 'marriage-cert-line',
    },
    spouse: { name: 'marriage-cert-groom-name', birth: true, fill: { father: 'marriage-cert-groom-father', mother: 'marriage-cert-groom-mother' } },
  });
  attachMockAutofill({
    name: 'death-cert-name', record: 'death',
    fill: {
      deathDate: 'death-cert-death-date', age: 'death-cert-age', placeOfDeath: 'death-cert-place-of-death', burialDate: 'death-cert-burial-date', burialPlace: 'death-cert-burial-place',
      officiant: 'death-cert-priest', bookNo: 'death-cert-book-no', page: 'death-cert-page', line: 'death-cert-line',
    },
  });

});