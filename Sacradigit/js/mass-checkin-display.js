/* ============================================
   SacraDigit Admin — Mass check-in display
   A full-screen view meant for a projector/TV
   at church: big QR code + short code, and a
   live count of who has checked in. Built by
   this module (no HTML needed on the page);
   styles in Sacradigit/css/mass-checkin.css.
   ============================================ */

import QRCode from 'qrcode';
import { confirmDialog } from './admin-ui.js';
import {
  checkInReady, startSession, closeSession, watchSessionCheckIns,
  codeFor, rotateCode, checkInUrl, formatCode, massStart,
} from '../../shared/js/mass-checkin.js';
import { AGE_GROUPS, sumHeadcount, headcountText, addHeadcount } from '../../shared/js/checkin-companions.js';
import { currentUserName } from '../../shared/js/auth.js';

const escapeHtml = (s) => { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; };

export function initCheckInDisplay({ showToast }) {
  document.body.insertAdjacentHTML('beforeend', `
    <section id="checkin-display" class="ci-display hidden" role="dialog" aria-modal="true" aria-labelledby="ci-title">
      <div class="ci-top">
        <button type="button" class="ci-btn ci-btn-ghost" id="ci-back">‹ Back to Masses</button>
        <div class="ci-top-actions">
          <button type="button" class="ci-btn ci-btn-ghost" id="ci-fullscreen">Full screen</button>
          <button type="button" class="ci-btn ci-btn-danger" id="ci-close">Close Check-in</button>
        </div>
      </div>
      <div class="ci-body">
        <div class="ci-left">
          <p class="ci-eyebrow">Our Lady of Fatima Parish</p>
          <h2 class="ci-title" id="ci-title"></h2>
          <p class="ci-sub" id="ci-sub"></p>
          <ol class="ci-steps">
            <li>Open your phone camera</li>
            <li>Point it at the QR code</li>
            <li>Tap the link to check in</li>
          </ol>
          <p class="ci-or">No camera? Open <strong>SacraDigit</strong> — the check-in box is right on your dashboard. Enter:</p>
          <p class="ci-code" id="ci-code"></p>
        </div>
        <div class="ci-right">
          <div class="ci-qr" id="ci-qr"></div>
          <div class="ci-count"><span id="ci-count">0</span> people at this Mass</div>
          <p class="ci-ages" id="ci-ages"></p>
          <form class="ci-headcount" id="ci-headcount" autocomplete="off">
            <p class="ci-headcount-title">Add people without a phone (children, seniors)</p>
            <div class="ci-headcount-row">
              ${AGE_GROUPS.map(g => `<label>${g.label} <small>${g.hint}</small><input type="number" min="0" max="200" value="0" data-age="${g.key}" /></label>`).join('')}
              <button type="submit" class="ci-btn">Add</button>
            </div>
          </form>
          <p class="ci-closes" id="ci-closes"></p>
        </div>
      </div>
      <div class="ci-recent" id="ci-recent" aria-live="polite"></div>
    </section>`);

  const el = document.getElementById('checkin-display');
  let session = null;
  let unwatch = null;
  let closeTimer = null;

  async function show(sess, code) {
    session = sess;
    const when = massStart(sess.massDate, sess.massTime);
    document.getElementById('ci-title').textContent = sess.title || 'Holy Mass';
    document.getElementById('ci-sub').textContent = when
      ? when.toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : sess.massDate;
    document.getElementById('ci-code').textContent = formatCode(code);
    document.getElementById('ci-qr').innerHTML = await QRCode.toString(checkInUrl(sess.id, code), {
      type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1e2a4a', light: '#ffffff' },
    });
    const closes = new Date(sess.closesAt);
    document.getElementById('ci-closes').textContent = `Check-in closes at ${closes.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;

    if (unwatch) unwatch();
    unwatch = watchSessionCheckIns(sess.id, (items) => {
      // Everyone counts: each check-in is the person plus the family they added, and the door headcount adds the rest.
      const heads = sumHeadcount(items);
      document.getElementById('ci-count').textContent = heads.total;
      document.getElementById('ci-ages').textContent = heads.total
        ? `${items.filter(c => !String(c.parishionerKey || '').startsWith('headcount:')).length} checked in by phone · ${AGE_GROUPS.map(g => `${heads[g.key]} ${g.label.toLowerCase()}`).join(' · ')}`
        : '';
      const recent = items.slice().sort((a, b) => String(b.checkedInAt).localeCompare(String(a.checkedInAt))).slice(0, 8);
      // First names only on the big screen, for privacy.
      document.getElementById('ci-recent').innerHTML = recent.length
        ? `<span class="ci-recent-label">Welcome,</span> ${recent.map(c => `<span class="ci-chip">${escapeHtml(String(c.parishionerName || '').split(' ')[0])}</span>`).join('')}`
        : '<span class="ci-recent-label">Waiting for the first check-in…</span>';
    });

    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => hide(), Math.max(0, closes.getTime() - Date.now()));

    el.classList.remove('hidden');
    document.body.classList.add('ci-open');
  }

  function hide() {
    if (unwatch) { unwatch(); unwatch = null; }
    clearTimeout(closeTimer);
    el.classList.add('hidden');
    document.body.classList.remove('ci-open');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    session = null;
  }

  document.getElementById('ci-headcount').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!session) return;
    const counts = Object.fromEntries([...e.currentTarget.querySelectorAll('[data-age]')].map(i => [i.dataset.age, Number(i.value) || 0]));
    try {
      await addHeadcount(session, counts, { byName: currentUserName() });
      e.currentTarget.querySelectorAll('[data-age]').forEach(i => { i.value = 0; });
      showToast(`Added: ${headcountText({ ...counts, total: counts.kids + counts.teens + counts.adults })}.`);
    } catch (err) {
      console.error('Could not add the headcount:', err);
      showToast(err.message || 'Couldn’t add them.', true);
    }
  });
  document.getElementById('ci-back').addEventListener('click', hide);
  document.getElementById('ci-fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  });
  document.getElementById('ci-close').addEventListener('click', async () => {
    if (!session) return;
    if (!(await confirmDialog({ title: 'Close check-in for this Mass?', message: 'Parishioners won’t be able to check in after this.', confirmLabel: 'Close check-in', tone: 'danger' }))) return;
    try {
      await closeSession(session.id);
      showToast('Check-in closed.');
      hide();
    } catch (err) {
      console.error('Failed to close check-in:', err);
      showToast("Couldn't close check-in.", true);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.classList.contains('hidden') && !document.fullscreenElement) hide();
  });

  return {
    /** Start check-in for a Mass ({ id?, date, time, title }). */
    async start(mass) {
      if (!checkInReady()) {
        showToast('Mass check-in isn’t set up on the backend yet. Deploy the check-in update first.', true);
        return;
      }
      try {
        const { session: sess, code } = await startSession(mass);
        await show(sess, code);
        showToast('Check-in is open.');
      } catch (err) {
        console.error('Failed to start check-in:', err);
        showToast(err.message || "Couldn't start check-in.", true);
      }
    },
    /** Show an open session's QR code and code again — on any staff device, any number of times. */
    async resume(sess) {
      try {
        let code = await codeFor(sess.id);
        if (!code) {
          // Opened before codes were shared between devices: make a new one.
          if (!(await confirmDialog({ title: 'Show a new check-in code?', message: 'This check-in’s code isn’t saved for other devices. Any screen still showing the old code will need the new one.', confirmLabel: 'Show new code' }))) return false;
          const fresh = await rotateCode(sess.id);
          sess = fresh.session || sess;
          code = fresh.code;
        }
        await show(sess, code);
        return true;
      } catch (err) {
        console.error('Failed to reopen check-in:', err);
        showToast(err.message || "Couldn't reopen check-in.", true);
        return false;
      }
    },
  };
}
