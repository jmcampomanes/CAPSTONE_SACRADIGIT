import { currentUserName } from './auth.js';
import { client } from './amplify-init.js';
import { holdsSlot } from './request-status.js';
import { actorFields } from './activity-log.js';
/* ============================================
   SacraDigit — Fixed Service Schedules
   Shared by user/user-request-service.js (parishioner
   slot picker) and the admin Blessings / Schedule
   Offers pages.

   Every requestable service has fixed weekly time
   slots with a capacity. A parishioner picks one open
   slot: sacraments and special Masses are saved
   straight away as 'scheduled' (date + time filled in);
   blessings are saved as 'pending' — still holding the
   slot — until the office approves ('scheduled') or
   declines them (see needsApproval() in
   service-catalog.js). The admin can also cancel a
   booking if the parish can't honour it (status
   'declined' + declineReason).

   Keys match the `type` stored on Blessing records
   (the service's display name in
   user-request-service.js's catalog).

   days: 0 = Sunday … 6 = Saturday
   capacity: bookings allowed per slot (e.g. group
             baptisms take many families at once)
   leadDays: earliest bookable day, counted from today
             (never less than MIN_LEAD_DAYS — nothing is
             booked or moved onto the same day)
   windowDays: how far ahead the picker shows
   location: where it happens; `locationField` means
             "use this detail the requester typed"

   Closures: any SpecialSchedule record with type
   CLOSURE_TYPE ("No Services (Parish Closed)") blocks
   every slot from its startDate to endDate. Admins add
   these on the Special Schedules page.
   ============================================ */

const WEEKDAYS = [1, 2, 3, 4, 5, 6];      // Mon–Sat
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

export const SERVICE_SCHEDULES = {
  // Sacraments
  'Baptism':                     { days: [6],       times: ['11:00 AM'],                                     capacity: 10, leadDays: 14, windowDays: 60,  location: 'Main Church' }, // Common Baptism, Saturdays 11 AM; book 2 weeks ahead (parish rules)
  'Confirmation':                { days: [6],       times: ['09:00 AM'],                                     capacity: 20, leadDays: 14, windowDays: 90,  location: 'Main Church' },
  'First Communion':             { days: [6],       times: ['09:00 AM'],                                     capacity: 30, leadDays: 14, windowDays: 90,  location: 'Main Church' },
  'Confession / Reconciliation': { days: [6],       times: ['04:00 PM', '04:30 PM', '05:00 PM'],             capacity: 5,  leadDays: 1,  windowDays: 21,  location: 'Main Church' },
  'Anointing of the Sick':       { days: EVERY_DAY, times: ['09:00 AM', '02:00 PM'],                         capacity: 1,  leadDays: 1,  windowDays: 14,  locationField: 'Location (Home / Hospital)' },
  'Wedding':                     { days: WEEKDAYS,  times: ['08:00 AM', '10:00 AM', '01:00 PM', '03:00 PM'], capacity: 1,  leadDays: 90, windowDays: 365, location: 'Main Church' }, // book 3 months ahead (parish rules)
  'Holy Orders':                 { days: [6],       times: ['09:00 AM'],                                     capacity: 1,  leadDays: 90, windowDays: 365, location: 'Main Church' },

  // Special Masses
  'Funeral Mass':                { days: WEEKDAYS,  times: ['08:00 AM', '10:00 AM', '02:00 PM'],             capacity: 1,  leadDays: 1,  windowDays: 14,  location: 'Main Church' },
  // Mass at the wake (the priest travels). Capacity 3 = one wake Mass per priest at the same hour;
  // the priest chosen on the form is what keeps one priest from being in two places (see priest-picker.js).
  'Wake Mass':                   { days: EVERY_DAY, times: ['10:00 AM', '03:00 PM', '07:00 PM'],             capacity: 3,  leadDays: 1,  windowDays: 14,  locationField: 'Wake Address' },
  // Columbary is open Tue–Sun and closed Mondays (parish rules)
  'Inurnment':                   { days: [2, 3, 4, 5, 6], times: ['09:00 AM', '10:00 AM', '03:00 PM'],     capacity: 1,  leadDays: 2,  windowDays: 60,  location: 'Parish Columbary' },
  'Anniversary Mass':            { days: [5, 6],    times: ['10:00 AM', '03:00 PM'],                         capacity: 1,  leadDays: 7,  windowDays: 120, location: 'Main Church' },
  'Baccalaureate Mass':          { days: [1, 2, 3, 4, 5], times: ['09:00 AM', '02:00 PM'],                   capacity: 1,  leadDays: 14, windowDays: 180, location: 'Main Church' },

  // Blessings
  'House Blessing':              { days: WEEKDAYS,  times: ['09:00 AM', '10:30 AM', '02:00 PM', '03:30 PM'], capacity: 1,  leadDays: 2,  windowDays: 45,  locationField: 'Complete Address' },
  'Vehicle / Item Blessing':     { days: EVERY_DAY, times: ['08:00 AM', '05:00 PM'],                         capacity: 5,  leadDays: 1,  windowDays: 30,  location: 'Church Parking Area' },
  'Business Dedication':         { days: WEEKDAYS,  times: ['09:00 AM', '02:00 PM'],                         capacity: 1,  leadDays: 3,  windowDays: 60,  locationField: 'Business Address' },
  'Pet Blessing':                { days: [6],       times: ['03:00 PM'],                                     capacity: 10, leadDays: 1,  windowDays: 45,  location: 'Church Grounds' },
};

/* ---------- Edits saved by ITech (ServiceSlot records) ----------
   Sacra ITech → Service Schedules saves one ServiceSlot per changed
   service (days, times, capacity). They're applied on top of the table
   above as soon as they load, so every page — the parishioner cards and
   slot picker, the admin booking pages, the assistant — uses them.
   No record for a service = the defaults above. */

/** The built-in defaults, before any edits (for "Reset to default"). */
export const DEFAULT_SERVICE_SCHEDULES = JSON.parse(JSON.stringify(SERVICE_SCHEDULES));

/** Applies ServiceSlot records to SERVICE_SCHEDULES (and undoes removed ones). */
export function applyServiceSlots(slots = []) {
  const byType = new Map(slots.filter(r => r?.serviceType).map(r => [r.serviceType, r]));
  for (const [type, base] of Object.entries(DEFAULT_SERVICE_SCHEDULES)) {
    const r = byType.get(type);
    const days = (r?.days || []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
    const times = (r?.times || []).filter(Boolean);
    SERVICE_SCHEDULES[type] = {
      ...base,
      ...(days.length ? { days: [...new Set(days)].sort((x, y) => x - y) } : {}),
      ...(times.length ? { times: [...times].sort((x, y) => timeToMinutes(x) - timeToMinutes(y)) } : {}),
      ...(r?.capacity > 0 ? { capacity: r.capacity } : {}),
    };
  }
}

/** All saved ServiceSlot records ([] if none or unreachable). */
export async function listServiceSlots() {
  if (!client.models.ServiceSlot) return [];
  const items = [];
  let nextToken;
  do {
    const res = await client.models.ServiceSlot.list({ limit: 1000, nextToken });
    if (res.errors?.length) throw new Error(res.errors.map(e => e.message).join('; '));
    items.push(...res.data);
    nextToken = res.nextToken;
  } while (nextToken);
  return items;
}

/** Resolves once saved edits are applied (never rejects; defaults stay on error). */
export const serviceSchedulesReady = listServiceSlots()
  .then(applyServiceSlots)
  .catch(err => console.warn('Service schedule edits unavailable, using defaults:', err));

// Used for any type that isn't in the table above (e.g. an old record
// type), so the picker still works instead of breaking.
const DEFAULT_SCHEDULE = { days: WEEKDAYS, times: ['09:00 AM', '02:00 PM'], capacity: 1, leadDays: 1, windowDays: 30, location: 'Main Church' };

// Every booking — parishioner or office — is made at least this many days
// ahead, and a booking can be rescheduled only until the day before it.
export const MIN_LEAD_DAYS = 1;

// Ended bookings and unpaid expired holds free their slot (request-status.js).

export const CLOSURE_TYPE = 'No Services (Parish Closed)';

/** Pull the closure ranges out of a list of SpecialSchedule records. */
export function closuresFrom(specialSchedules = []) {
  return specialSchedules
    .filter(s => s.type === CLOSURE_TYPE && s.startDate && s.status !== 'Cancelled')
    .map(s => ({ start: s.startDate, end: s.endDate || s.startDate, name: s.name }));
}

/** The closure covering an ISO date, or null. */
export function closureOn(iso, closures = []) {
  return closures.find(c => iso >= c.start && iso <= c.end) || null;
}

/**
 * Live-subscribe to closure ranges. Calls onChange(closures) on every
 * update; quietly does nothing if the SpecialSchedule model isn't deployed.
 */
export function watchClosures(client, onChange) {
  if (!client.models.SpecialSchedule) return;
  client.models.SpecialSchedule.observeQuery().subscribe({
    next: ({ items }) => onChange(closuresFrom(items)),
    error: (err) => console.error('Failed to load parish closures:', err),
  });
}

export function scheduleFor(type) {
  return SERVICE_SCHEDULES[type] || DEFAULT_SCHEDULE;
}

/** True while a booked slot can still be moved: up to the day before its date. */
export function canReschedule(record, todayIso = toLocalISODate()) {
  return !!record && record.status === 'scheduled' && !!record.date && record.date > todayIso;
}

/** True once a booked slot's date has passed — the service already happened,
    but nothing ever flips its status to 'completed' (that's a manual, rarely-used
    state in this model), so screens that group/label by status treat a past
    'scheduled' record as effectively completed instead of leaving it stuck as
    upcoming forever. */
export function isPastSchedule(record, todayIso = toLocalISODate()) {
  return !!record && record.status === 'scheduled' && !!record.date && record.date < todayIso;
}

export function toLocalISODate(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Plain-English summary, e.g. "Sundays · 10:00 AM, 11:00 AM". */
export function describeSchedule(type) {
  const s = scheduleFor(type);
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let days;
  if (s.days.length === 7) days = 'Daily';
  else if (s.days.join() === WEEKDAYS.join()) days = 'Mon–Sat';
  else if (s.days.join() === '1,2,3,4,5') days = 'Mon–Fri';
  else days = s.days.map(d => names[d]).join(', ');
  return `${days} · ${s.times.join(', ')}`;
}

/** The date a slot record occupies: confirmed `date`, else the pending `preferredDate`. */
function slotDateOf(record) {
  return record.status === 'pending' ? (record.preferredDate || record.date) : (record.date || record.preferredDate);
}

/** Map of "YYYY-MM-DD|hh:MM AM" -> booked count, for one service type. */
export function bookedCounts(records, type, { excludeId } = {}) {
  const counts = new Map();
  records.forEach(r => {
    // excludeId only matters when it's actually set — records from the public
    // takenSlots query never carry an id (stripped for privacy), so without
    // this guard `r.id === excludeId` was `undefined === undefined` (true)
    // for every one of them, silently excluding every real booking from the
    // count and always showing full availability on the parishioner side.
    if (r.type !== type || !holdsSlot(r) || (excludeId && r.id === excludeId)) return;
    const date = slotDateOf(r);
    if (!date || !r.time) return;
    const key = `${date}|${r.time}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return counts;
}

/**
 * Upcoming bookable days for a service, each with its fixed slots and
 * how many places are left. Days where every slot is full are still
 * returned (flagged `full`) so the picker can show them greyed out.
 */
export function availableDays(type, records, { from = new Date(), excludeId, ignoreLead = false, closures = [] } = {}) {
  const s = scheduleFor(type);
  const counts = bookedCounts(records, type, { excludeId });
  const days = [];

  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const nowMinutes = from.getHours() * 60 + from.getMinutes();
  // ignoreLead (the parish office) skips the service's own lead time, but not the one-day minimum
  const firstOffset = ignoreLead ? MIN_LEAD_DAYS : Math.max(MIN_LEAD_DAYS, s.leadDays);

  for (let offset = firstOffset; offset <= s.windowDays; offset++) {
    const d = new Date(start);
    d.setDate(start.getDate() + offset);
    if (!s.days.includes(d.getDay())) continue;

    const iso = toLocalISODate(d);
    const closure = closureOn(iso, closures);
    if (closure) {
      days.push({ date: iso, slots: [], full: true, closed: closure.name });
      continue;
    }
    const slots = s.times
      .filter(time => offset > 0 || timeToMinutes(time) > nowMinutes) // same-day: only later slots
      .map(time => {
        const booked = counts.get(`${iso}|${time}`) || 0;
        return { time, booked, remaining: Math.max(0, s.capacity - booked), capacity: s.capacity };
      });
    if (!slots.length) continue;

    days.push({ date: iso, slots, full: slots.every(x => x.remaining === 0) });
  }
  return days;
}

/** True if the given slot still has room (used as a last check right before saving). */
export function slotHasRoom(type, records, date, time, { excludeId, closures = [] } = {}) {
  if (closureOn(date, closures)) return false;
  const s = scheduleFor(type);
  const booked = bookedCounts(records, type, { excludeId }).get(`${date}|${time}`) || 0;
  return booked < s.capacity;
}

/** Where the service takes place, using the requester's own address field when the service goes to them. */
/** Request-details key for a House Blessing map pin, stored as "lat, lng". */
export const MAP_PIN_LABEL = 'Map Pin';

/** Google Maps link for a stored "lat, lng" pin. */
export function googleMapsUrl(latLngText) {
  return `https://www.google.com/maps?q=${encodeURIComponent(latLngText)}`;
}

/**
 * Request-details key for the latest reschedule reason. There is no
 * reschedule column on the Blessing model, so the reason is kept in the
 * `details` JSON (shown on admin Details / user View like other details),
 * e.g. "Priest is sick — by Parish Office on Sep 25, 2026".
 */
export const RESCHEDULE_REASON_LABEL = 'Reschedule Reason';

/**
 * Request-details key set when the parish office approves a pending blessing,
 * e.g. "by the Parish Office on Oct 18, 2026" — so a later decline/cancel of
 * an approved booking reads "Cancelled", not "Not Approved", for the parishioner.
 */
export const APPROVED_LABEL = 'Approved';

/** Returns the record's `details` JSON string with the reschedule reason set. */
export function detailsWithRescheduleReason(detailsJson, reason, byWho) {
  let details = {};
  try { details = (typeof detailsJson === 'string' ? JSON.parse(detailsJson) : detailsJson) || {}; } catch { details = {}; }
  const on = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  details[RESCHEDULE_REASON_LABEL] = `${reason} — by ${byWho} on ${on}`;
  return JSON.stringify(details);
}

/**
 * Wires the "Reason for Rescheduling" field: quick-pick chips fill the
 * textarea (still editable). Returns { value(), reset(), showError() }.
 */
export function createReasonField(wrap) {
  const textarea = wrap.querySelector('textarea');
  const chips = [...wrap.querySelectorAll('.reason-chip')];
  const markChips = () => chips.forEach(c => c.classList.toggle('selected', c.dataset.reason === textarea.value.trim()));

  wrap.addEventListener('click', (e) => {
    const chip = e.target.closest('.reason-chip');
    if (!chip) return;
    textarea.value = chip.dataset.reason;
    wrap.classList.remove('has-error');
    markChips();
    textarea.focus();
  });
  textarea.addEventListener('input', () => { wrap.classList.remove('has-error'); markChips(); });

  return {
    value: () => textarea.value.trim(),
    reset() { textarea.value = ''; wrap.classList.remove('has-error'); markChips(); },
    showError() { wrap.classList.add('has-error'); textarea.focus(); },
  };
}

export function locationFor(type, details = {}) {
  const s = scheduleFor(type);
  if (s.locationField && details[s.locationField]) return details[s.locationField];
  return s.location || 'Main Church';
}

/**
 * Audit trail: records an admin booking action (e.g. 'Cancel') in the
 * existing AccessLog model, which shows on Sacra ITech → Activity Logs
 * and the admin's Profile → Activity Log. Never throws — a failed
 * log entry must not undo or block the action itself.
 */
export async function logBookingAction(client, { action, record, reason = '', userName = currentUserName() || 'Parish Office' }) {
  if (!client.models.AccessLog || !record) return;
  const when = [record.date || record.preferredDate, record.time].filter(Boolean).join(' ');
  const fileName = `Booking: ${record.type} — ${record.requesterName}${when ? ` (${when})` : ''}${reason ? ` · ${reason}` : ''}`;
  try {
    await client.models.AccessLog.create({ userName, fileName, action, ...actorFields() });
  } catch (err) {
    console.warn('Could not write audit log entry:', err);
  }
}

/**
 * Downloads a one-event .ics file for a booked service so the
 * parishioner can add it to Google/Apple/Outlook calendar. Times are
 * written as floating local time (no timezone), which calendar apps
 * read as the viewer's own zone — correct for a local parish.
 */
export function downloadBookingIcs({ title, date, time, location = '', description = '', durationMinutes = 60, uid }) {
  const start = timeToMinutes(time);
  const end = start + durationMinutes;
  const d = date.replace(/-/g, '');
  const hhmm = (mins) => `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}${String(mins % 60).padStart(2, '0')}00`;
  const esc = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SacraDigit//Parish Services//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid || `${d}-${hhmm(start)}-${Math.random().toString(36).slice(2)}`}@sacradigit`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${d}T${hhmm(start)}`,
    `DTEND:${d}T${hhmm(end)}`,
    `SUMMARY:${esc(title)}`,
    `LOCATION:${esc(location)}`,
    `DESCRIPTION:${esc(description)}`,
    'BEGIN:VALARM',
    'TRIGGER:-P1D',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(`Reminder: ${title} tomorrow`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${String(title).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'booking'}-${date}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function timeToMinutes(time12) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(time12 || '');
  if (!m) return 0;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  return h * 60 + Number(m[2]);
}

/**
 * Renders a date-strip + time-slot picker into `container` and calls
 * onChange({ date, time }) whenever the selection changes (null when
 * cleared). Returns { refresh(records), getValue(), clear() } so the
 * page can re-render it on live data updates without losing the
 * current selection unless that slot just filled up.
 */
/**
 * layout: 'strip' (default) shows a horizontal row of upcoming dates;
 * 'calendar' shows a month grid (like Facility Booking) with the chosen
 * day's times listed below it.
 */
export function createSlotPicker(container, { type, records = [], closures = [], excludeId, ignoreLead = false, layout = 'strip', onChange = () => {} }) {
  let current = null;
  let days = [];
  let activeDate = null;
  let calMonth = null; // calendar layout: first day of the month on screen
  let latestRecords = records;
  let latestClosures = closures;

  const fmtDay = (iso) => {
    const d = new Date(iso + 'T00:00:00');
    return {
      dow: d.toLocaleDateString('en-US', { weekday: 'short' }),
      day: d.getDate(),
      mon: d.toLocaleDateString('en-US', { month: 'short' }),
    };
  };

  function render() {
    days = availableDays(type, latestRecords, { excludeId, ignoreLead, closures: latestClosures });

    if (!days.length || days.every(d => d.closed)) {
      container.innerHTML = '<p class="slot-empty">No schedule is open for this service right now. Please contact the parish office.</p>';
      return;
    }

    // Drop the selection if its slot filled up in the meantime
    if (current) {
      const d = days.find(x => x.date === current.date);
      const slot = d && !d.closed && d.slots.find(x => x.time === current.time);
      if (!slot || slot.remaining === 0) { current = null; onChange(null); }
    }

    if (!activeDate || !days.some(d => d.date === activeDate && !d.closed)) {
      activeDate = (current && current.date) || (days.find(d => !d.full) || days.find(d => !d.closed)).date;
    }
    const active = days.find(d => d.date === activeDate);

    if (layout === 'calendar') { renderCalendar(active); return; }

    container.innerHTML = `
      <p class="slot-hint">${describeSchedule(type)}</p>
      <div class="slot-days" role="listbox" aria-label="Available dates">
        ${days.map(d => {
          const f = fmtDay(d.date);
          const title = d.closed ? ` title="Parish closed: ${d.closed.replace(/"/g, '&quot;')}"` : '';
          return `<button type="button" class="slot-day${d.date === activeDate ? ' active' : ''}${d.full ? ' full' : ''}${d.closed ? ' closed' : ''}" data-date="${d.date}" ${d.full ? 'disabled' : ''} aria-selected="${d.date === activeDate}"${title}>
            <span class="slot-day-dow">${f.dow}</span>
            <span class="slot-day-num">${f.day}</span>
            <span class="slot-day-mon">${d.closed ? 'Closed' : d.full ? 'Full' : f.mon}</span>
          </button>`;
        }).join('')}
      </div>
      <div class="slot-times" role="listbox" aria-label="Available times">${timesHtml(active)}</div>
    `;
  }

  function timesHtml(active) {
    return active.slots.map(sl => {
      const selected = current && current.date === active.date && current.time === sl.time;
      const left = sl.capacity > 1 ? `${sl.remaining} of ${sl.capacity} left` : (sl.remaining ? 'Open' : 'Booked');
      return `<button type="button" class="slot-time${selected ? ' selected' : ''}" data-time="${sl.time}" ${sl.remaining === 0 ? 'disabled' : ''} aria-selected="${!!selected}">
        <span class="slot-time-label">${sl.time}</span>
        <span class="slot-time-left">${sl.remaining === 0 ? 'Full' : left}</span>
      </button>`;
    }).join('');
  }

  // Month grid: schedule days are green (open) or red (full); days the
  // service doesn't run, closures, and dates outside the booking window
  // are greyed out. Navigation is limited to months that have schedule days.
  function renderCalendar(active) {
    const monthStart = iso => { const d = new Date(iso + 'T00:00:00'); return new Date(d.getFullYear(), d.getMonth(), 1); };
    const firstMonth = monthStart(days[0].date);
    const lastMonth = monthStart(days[days.length - 1].date);
    if (!calMonth || calMonth < firstMonth || calMonth > lastMonth) calMonth = monthStart(activeDate);

    const byDate = new Map(days.map(d => [d.date, d]));
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const todayIso = toLocalISODate();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    let cells = '';
    for (let i = 0; i < calMonth.getDay(); i++) cells += '<span class="slot-cal-day empty"></span>';
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = toLocalISODate(new Date(year, month, day));
      const d = byDate.get(iso);
      const state = !d ? 'off' : d.closed ? 'closed' : d.full ? 'full' : 'open';
      const title = d && d.closed ? ` title="Parish closed: ${d.closed.replace(/"/g, '&quot;')}"` : d && d.full ? ' title="Fully booked"' : '';
      cells += `<button type="button" class="slot-cal-day ${state}${iso === activeDate ? ' active' : ''}${iso === todayIso ? ' today' : ''}" data-date="${iso}" ${state === 'open' ? '' : 'disabled'} aria-pressed="${iso === activeDate}"${title}>${day}</button>`;
    }

    const activeLabel = new Date(active.date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

    container.innerHTML = `
      <p class="slot-hint">${describeSchedule(type)}</p>
      <div class="slot-cal">
        <div class="slot-cal-nav">
          <button type="button" class="slot-cal-nav-btn" data-cal-step="-1" aria-label="Previous month" ${calMonth <= firstMonth ? 'disabled' : ''}>
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/></svg>
          </button>
          <span class="slot-cal-month">${calMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
          <button type="button" class="slot-cal-nav-btn" data-cal-step="1" aria-label="Next month" ${calMonth >= lastMonth ? 'disabled' : ''}>
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/></svg>
          </button>
        </div>
        <div class="slot-cal-weekdays"><span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span></div>
        <div class="slot-cal-grid">${cells}</div>
        <div class="slot-cal-legend">
          <span class="slot-cal-legend-item"><span class="slot-cal-dot open"></span>Available</span>
          <span class="slot-cal-legend-item"><span class="slot-cal-dot full"></span>Fully Booked</span>
        </div>
      </div>
      <p class="slot-times-heading">Times on ${activeLabel}</p>
      <div class="slot-times" role="listbox" aria-label="Available times">${timesHtml(active)}</div>
    `;
  }

  container.addEventListener('click', (e) => {
    const navBtn = e.target.closest('[data-cal-step]');
    if (navBtn && !navBtn.disabled) {
      calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + Number(navBtn.dataset.calStep), 1);
      render();
      return;
    }
    const dayBtn = e.target.closest('.slot-day, .slot-cal-day');
    if (dayBtn && !dayBtn.disabled && dayBtn.dataset.date) {
      activeDate = dayBtn.dataset.date;
      render();
      return;
    }
    const timeBtn = e.target.closest('.slot-time');
    if (timeBtn && !timeBtn.disabled) {
      current = { date: activeDate, time: timeBtn.dataset.time };
      render();
      onChange(current);
    }
  });

  render();

  return {
    refresh(nextRecords) { latestRecords = nextRecords; render(); },
    setClosures(nextClosures) { latestClosures = nextClosures; render(); },
    getValue() { return current; },
    clear() { current = null; activeDate = null; render(); },
  };
}
