/* ============================================
   SacraDigit — Choose a priest
   Shown on every Request a Service form right after the
   date and time are picked. The parish has a few priests
   (the list is set in Parish Rules & Fees, parish-rules.js);
   a priest who is already booked for another service at the
   same date and time is shown as taken, so he is never in
   two places at once.

   The choice is saved on the request under PRIEST_KEY
   ("Assigned Priest", the same key the office uses when it
   assigns a priest on the schedule offers page, and the one
   Statistics reads). "Any available priest" leaves it empty
   and the office assigns one.

   Who is booked comes from the same booked-slot rows the date
   picker uses. Each row carries the priest as `priest` (what
   the takenSlots query returns) or inside `details` (what a
   direct read of the Blessing table returns).
   ============================================ */

import { PRIEST_KEY } from './sacrament-prep.js';
import { holdsSlot } from './request-status.js';
import { parishPriests } from './parish-rules.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The priest named on a booked-slot row, or ''. */
export function rowPriest(row) {
  if (row?.priest) return String(row.priest);
  try {
    const d = typeof row?.details === 'string' ? JSON.parse(row.details) : row?.details;
    return d?.[PRIEST_KEY] ? String(d[PRIEST_KEY]) : '';
  } catch { return ''; }
}

/**
 * Priests already booked at a date and time.
 * ignoreType: a group service (group Baptism, Confirmation...) is one event, so a priest who is
 * already taking another booking of the same service at that time is still free for it.
 */
export function busyPriests(rows, date, time, { ignoreType = '' } = {}) {
  const busy = new Set();
  for (const r of rows || []) {
    const priest = rowPriest(r);
    if (!priest) continue;
    if ((r.date || r.preferredDate) !== date || r.time !== time) continue;
    if (!holdsSlot(r)) continue;
    if (ignoreType && r.type === ignoreType) continue;
    busy.add(priest.toLowerCase());
  }
  return busy;
}

/**
 * Mounts the picker into `box`.
 *   getRows()  the booked-slot rows (called on every refresh)
 *   getSlot()  the chosen { date, time } or null
 * Returns { refresh(), getValue(), isComplete(), setError(on) }.
 *   getValue() → { priest } with priest '' for "Any available priest"
 *   isComplete() is false until a choice is made.
 */
export function createPriestPicker(box, { serviceName, getRows, getSlot, onChange = () => {} }) {
  let choice = null; // null = not chosen, '' = any available, otherwise a name

  function render() {
    const slot = getSlot();
    box.classList.remove('has-error');
    if (!slot) {
      box.innerHTML = `
        <p class="form-label">Priest <span class="text-red-500">*</span></p>
        <p class="svc-priest-hint">Pick a date and time first, then choose a priest.</p>`;
      return;
    }
    const busy = busyPriests(getRows(), slot.date, slot.time, { ignoreType: serviceName });
    const priests = parishPriests();
    // A priest who became busy since he was chosen can't stay chosen.
    if (choice && busy.has(choice.toLowerCase())) choice = null;
    const row = (value, title, sub, { taken = false } = {}) => `
      <label class="svc-priest${taken ? ' is-taken' : ''}">
        <input type="radio" name="svc-priest" value="${esc(value)}" ${taken ? 'disabled' : ''} ${choice === value ? 'checked' : ''} />
        <span class="svc-priest-name">${esc(title)}</span>
        <span class="svc-priest-sub">${esc(sub)}</span>
      </label>`;
    box.innerHTML = `
      <p class="form-label">Priest <span class="text-red-500">*</span></p>
      <p class="svc-priest-hint">Choose who you would like for ${esc(slot.time)}. A priest already booked at that time can’t be chosen.</p>
      <div class="svc-priest-list" role="radiogroup" aria-label="Priest">
        ${priests.map(name => busy.has(name.toLowerCase())
          ? row(name, name, 'Already booked at this time', { taken: true })
          : row(name, name, 'Available')).join('')}
        ${row('', 'Any available priest', 'The parish office will assign one')}
      </div>`;
    // The "any" option has the empty string as value, so mark it checked only when it was chosen.
    const any = box.querySelector('input[value=""]');
    if (any) any.checked = choice === '';
  }

  box.addEventListener('change', (e) => {
    if (e.target.name !== 'svc-priest') return;
    choice = e.target.value;
    box.classList.remove('has-error');
    onChange(choice);
  });

  render();
  return {
    refresh: render,
    getValue: () => ({ priest: choice || '' }),
    isComplete: () => choice !== null,
    setError(on) { box.classList.toggle('has-error', !!on); },
  };
}
