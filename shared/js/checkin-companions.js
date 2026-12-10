/* ============================================
   SacraDigit — Who came to Mass (counts by age)
   A QR check-in counts one person: the one holding the phone.
   Children and many older parishioners have no phone, so two
   things add them to the attendance:

   1. After checking in, the parishioner is asked "Did you bring
      family?" and gives how many children, teens and other adults
      came with them (mountCompanionsPrompt). It is saved on their
      own check-in. Nothing is asked before the check-in, so
      checking in stays one tap.
   2. At the door, an usher or the Secretary can add a headcount for
      anyone without a phone (addHeadcount, on the Mass check-in screen).
      It is saved as one extra check-in row marked "headcount:".

   Age groups (everyone counted, nobody named):
     kids    12 and under
     teens   13 to 17
     adults  18 and over

   A check-in row holds:
     companions    { kids, teens, adults } who came with the person
     selfAgeGroup  the person's own group, worked out by the backend
                   from the birthdate on their profile (empty = adults)
   Needs the backend changes in BACKEND_PROMPT_ATTENDANCE_AGE_GROUPS.md.
   Until they are deployed, nothing here shows and check-in works as before.
   ============================================ */

import { client } from './amplify-init.js';

export const AGE_GROUPS = [
  { key: 'kids', label: 'Children', hint: '12 and under' },
  { key: 'teens', label: 'Teens', hint: '13 to 17' },
  { key: 'adults', label: 'Adults', hint: '18 and over' },
];
const KEYS = AGE_GROUPS.map(g => g.key);
const MAX_EACH = 30;

const num = (v) => Math.min(MAX_EACH, Math.max(0, Math.floor(Number(v) || 0)));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Can the browser save companions? (the backend mutation is deployed) */
export const companionsReady = () => !!(client.mutations && client.mutations.setCheckInCompanions);

/** True for the extra rows an usher adds for people without a phone. */
export const isHeadcountRow = (c) => String(c?.parishionerKey || '').startsWith('headcount:');

function parseCompanions(c) {
  let raw = c?.companions;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
  return Object.fromEntries(KEYS.map(k => [k, num(raw?.[k])]));
}

/**
 * Everyone one check-in row stands for, by age group: { kids, teens, adults, total }.
 * A person's own row counts them (in their own group; adults when unknown) plus the companions.
 * A usher's headcount row counts only what was typed.
 */
export function headcountOf(c) {
  const out = parseCompanions(c);
  if (!isHeadcountRow(c)) {
    const own = KEYS.includes(c?.selfAgeGroup) ? c.selfAgeGroup : 'adults';
    out[own] += 1;
  }
  out.total = out.kids + out.teens + out.adults;
  return out;
}

/** Adds up headcountOf() over many check-in rows. */
export function sumHeadcount(rows) {
  const sum = { kids: 0, teens: 0, adults: 0, total: 0 };
  for (const c of rows || []) {
    const h = headcountOf(c);
    KEYS.forEach(k => { sum[k] += h[k]; });
    sum.total += h.total;
  }
  return sum;
}

/** "3 people: 1 child, 1 teen, 1 adult" */
export function headcountText(h) {
  const word = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const parts = [h.kids && word(h.kids, 'child', 'children'), h.teens && word(h.teens, 'teen', 'teens'), h.adults && word(h.adults, 'adult', 'adults')].filter(Boolean);
  return `${word(h.total, 'person', 'people')}${parts.length ? `: ${parts.join(', ')}` : ''}`;
}

/* ---------- saving ---------- */

/** Saves who came with the person on one of their own check-ins. */
export async function saveCompanions(checkInId, counts) {
  if (!companionsReady()) throw new Error('Counting family isn’t set up yet.');
  const clean = Object.fromEntries(KEYS.map(k => [k, num(counts?.[k])]));
  const res = await client.mutations.setCheckInCompanions({ checkInId, companions: JSON.stringify(clean) });
  if (res.errors?.length) throw new Error(res.errors.map(e => e.message).join('; '));
  const body = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  if (body && body.ok === false) throw new Error(body.message || 'Couldn’t save that.');
  return clean;
}

/**
 * Staff: adds a headcount for people without a phone at a Mass that is open for check-in.
 * session: a MassCheckInSession row.
 */
export async function addHeadcount(session, counts, { byName = 'Parish staff' } = {}) {
  const clean = Object.fromEntries(KEYS.map(k => [k, num(counts?.[k])]));
  if (!KEYS.some(k => clean[k] > 0)) throw new Error('Add at least one person.');
  const res = await client.models.MassCheckIn.create({
    sessionId: session.id,
    massDate: session.massDate,
    massTime: session.massTime,
    title: session.title || undefined,
    parishionerKey: `headcount:${session.id}:${Date.now()}`,
    parishionerName: `Headcount added by ${byName}`,
    companions: JSON.stringify(clean),
  });
  if (res.errors?.length) throw new Error(res.errors.map(e => e.message).join('; '));
  return res.data;
}

/* ---------- the "did you bring family?" box ---------- */

let styled = false;
function addStyles() {
  if (styled) return;
  styled = true;
  const style = document.createElement('style');
  style.textContent = `
  .cc-box { background:#fff; color:#111827; border:1px solid #e5e7eb; border-radius:.9rem; padding:.9rem 1rem; text-align:left; margin-top:.9rem; }
  .cc-title { font-weight:700; font-size:.95rem; margin:0; }
  .cc-sub { font-size:.8rem; color:#6b7280; margin:.15rem 0 .7rem; }
  .cc-rows { display:grid; gap:.5rem; }
  .cc-row { display:flex; align-items:center; justify-content:space-between; gap:.75rem; }
  .cc-label { font-size:.9rem; font-weight:600; }
  .cc-label small { display:block; font-weight:400; font-size:.75rem; color:#6b7280; }
  .cc-step { display:flex; align-items:center; gap:.4rem; }
  .cc-step button { width:2.25rem; height:2.25rem; border-radius:999px; border:1px solid #d1d5db; background:#f9fafb; font-size:1.25rem; line-height:1; cursor:pointer; color:#111827; }
  .cc-step button:disabled { opacity:.4; cursor:default; }
  .cc-step output { min-width:1.75rem; text-align:center; font-weight:700; font-size:1.05rem; }
  .cc-actions { display:flex; flex-wrap:wrap; gap:.5rem; margin-top:.8rem; }
  .cc-msg { font-size:.8rem; margin:.5rem 0 0; }
  .cc-msg.err { color:#b91c1c; } .cc-msg.ok { color:#15803d; }
  :root[data-theme="dark"] .cc-box { background:#1c2332; color:#f1f3f7; border-color:#3a4459; }
  :root[data-theme="dark"] .cc-step button { background:#242c3e; border-color:#3a4459; color:#f1f3f7; }
  :root[data-theme="dark"] .cc-sub, :root[data-theme="dark"] .cc-label small { color:#aab3c7; }`;
  document.head.appendChild(style);
}

/**
 * Shows "Did you bring family to this Mass?" in `host`, with a counter per age group.
 * The person pressing Save writes it on their check-in; "Just me" closes it.
 *   checkInId  the check-in row to save to (res.checkIn.id from submitCheckIn)
 *   current    counts already saved ({ kids, teens, adults }), if any
 *   onDone(counts|null)  after Save (counts) or "Just me" (null)
 * Does nothing (and returns false) when the backend can't save it yet.
 */
export function mountCompanionsPrompt(host, { checkInId, current = null, onDone = () => {} } = {}) {
  if (!host || !checkInId || !companionsReady()) return false;
  addStyles();
  const counts = Object.fromEntries(KEYS.map(k => [k, num(current?.[k])]));
  let busy = false;
  let message = null;

  function render() {
    const total = KEYS.reduce((n, k) => n + counts[k], 0);
    host.innerHTML = `
      <div class="cc-box">
        <p class="cc-title">Did you bring family to this Mass?</p>
        <p class="cc-sub">Count the people with you, by age, so the parish knows how many attended. No names needed.</p>
        <div class="cc-rows">
          ${AGE_GROUPS.map(g => `
          <div class="cc-row">
            <span class="cc-label">${esc(g.label)}<small>${esc(g.hint)}</small></span>
            <span class="cc-step">
              <button type="button" data-cc-minus="${g.key}" aria-label="Fewer ${esc(g.label.toLowerCase())}" ${counts[g.key] <= 0 || busy ? 'disabled' : ''}>−</button>
              <output aria-live="polite">${counts[g.key]}</output>
              <button type="button" data-cc-plus="${g.key}" aria-label="More ${esc(g.label.toLowerCase())}" ${counts[g.key] >= MAX_EACH || busy ? 'disabled' : ''}>+</button>
            </span>
          </div>`).join('')}
        </div>
        <div class="cc-actions">
          <button type="button" class="btn-lavender" data-cc-save ${busy || !total ? 'disabled' : ''}>${busy ? 'Saving…' : total ? `Add ${total} ${total === 1 ? 'person' : 'people'}` : 'Add them'}</button>
          <button type="button" class="btn-secondary" data-cc-skip ${busy ? 'disabled' : ''}>Just me</button>
        </div>
        ${message ? `<p class="cc-msg ${message.ok ? 'ok' : 'err'}" role="status">${esc(message.text)}</p>` : ''}
      </div>`;
  }

  host.onclick = async (e) => {
    const plus = e.target.closest('[data-cc-plus]')?.dataset.ccPlus;
    const minus = e.target.closest('[data-cc-minus]')?.dataset.ccMinus;
    if (plus || minus) {
      const k = plus || minus;
      counts[k] = num(counts[k] + (plus ? 1 : -1));
      message = null;
      render();
      return;
    }
    if (e.target.closest('[data-cc-skip]')) { host.innerHTML = ''; onDone(null); return; }
    if (e.target.closest('[data-cc-save]')) {
      busy = true; message = null; render();
      try {
        const saved = await saveCompanions(checkInId, counts);
        const total = KEYS.reduce((n, k) => n + saved[k], 0);
        host.innerHTML = `<div class="cc-box"><p class="cc-title">Thank you. ${total ? esc(headcountText({ ...saved, total })) : 'Just you'} added to your check-in.</p></div>`;
        onDone(saved);
      } catch (err) {
        console.error('Could not save who came with you:', err);
        busy = false;
        message = { ok: false, text: 'Couldn’t save that. Please try again, or tell the parish office.' };
        render();
      }
    }
  };
  render();
  return true;
}
