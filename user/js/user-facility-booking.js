/* ============================================
   SacraDigit — User Facility Booking Scripts (AWS Amplify)
   Runs after user-shell.js.
   "My Bookings" filters client-side by
   requesterName === hardcoded demo name.
   Cancel deletes the booking (no "cancelled"
   status in the FacilityBooking schema).

   Bookings are confirmed instantly: the hourly
   slot picker already prevents double-booking, so
   a new booking is saved as 'approved' with no
   admin review. Dates covered by a "No Services
   (Parish Closed)" special schedule can't be booked.
   ============================================ */

import { client } from '../../shared/js/amplify-init.js';
import { watchTakenSlots } from '../../shared/js/public-data.js';
import { currentUserName, currentUser } from '../../shared/js/auth.js';
import { watchClosures, closureOn } from '../../shared/js/service-schedule.js';
import { stepHistory } from '../../shared/js/step-history.js';
import { loadParishRules, facilityFee, peso } from '../../shared/js/parish-rules.js';
import { paymentsReady, submitPayment } from '../../shared/js/payments.js';
import { askPayment } from '../../shared/js/payment-wall.js';
import { trackingId } from '../../shared/js/tracking-id.js';

document.addEventListener('DOMContentLoaded', () => {

  const REQUESTER_NAME = currentUserName(); // the signed-in parishioner (auth.js)

  // The parish's two bookable facilities — keep in step with
  // Sacradigit/facility-booking.js and assistant/assistant-knowledge.js.
  // Photos live in sacradigit-images/facilities/ — replace the files there
  // to change them. `capacity: null` hides "Up to … pax".
  const facilities = [
    { id: 'multi-purpose', name: 'Multi-Purpose Hall', desc: 'Flexible open space for receptions, youth activities, seminars, and community events.', capacity: 150, availability: 'available', barColor: '#16a34a',
      photo: new URL('../../sacradigit-images/facilities/multi-purpose-hall.jpg', import.meta.url).href },
    { id: 'third-floor', name: '3rd Floor Hall', desc: 'Upper-floor space for prayer meetings, formations, ministry gatherings, and parish activities.', capacity: null, availability: 'available', barColor: '#8b8fc7',
      photo: new URL('../../sacradigit-images/facilities/third-floor.jpg', import.meta.url).href },
  ];

  let myBookings = [];
  // Pay-first: what the person chose in the payment pop-up for the booking in step 3.
  // { type: 'paid', amount, method, referenceNumber, min } or { type: 'parish', min }
  let payChoice = null;
  const bookingFee = (facility, duration) => {
    if (!paymentsReady()) return null;
    const fee = facilityFee(facility, duration);
    return fee.min > 0 ? fee : null;
  };
  loadParishRules(client).then(() => { if (bookingStep === 3) renderBookingConfirmation(); });

  const badgeClass = { pending: 'badge-amber', approved: 'badge-green', declined: 'badge-red' };
  const statusLabel = { pending: 'Pending', approved: 'Confirmed', declined: 'Cancelled' };
  const cancelableStatuses = ['pending', 'approved'];

  function renderFacilityGrid() {
    const grid = document.getElementById('facility-grid');
    grid.innerHTML = facilities.map(f => `
      <div class="facility-card">
        <div class="facility-card-bar" style="background-color:${f.barColor};"></div>
        ${f.photo ? `<div class="facility-photo"><img src="${f.photo}" alt="${escapeHtml(f.name)}" loading="lazy" /></div>` : ''}
        <div class="facility-card-body">
          <p class="facility-name">${f.name}</p>
          <p class="facility-desc">${f.desc}</p>
          <div class="facility-meta">
            ${f.capacity ? `<span class="facility-capacity"><svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-2.13a4 4 0 10-4-4 4 4 0 004 4zm6 0a4 4 0 10-3.5-5.93"/></svg>Up to ${f.capacity} pax</span>` : '<span></span>'}
            <span class="facility-avail-badge ${f.availability}">${f.availability === 'available' ? 'Available' : 'Limited Slots'}</span>
          </div>
        </div>
        <div class="facility-card-footer"><button type="button" class="btn-book-this" data-facility-id="${f.id}">Book This Facility</button></div>
      </div>`).join('');

    grid.querySelectorAll('.btn-book-this').forEach(btn => btn.addEventListener('click', () => openBookingPage(btn.dataset.facilityId)));
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    return div.innerHTML;
  }
  function formatShortDate(iso) {
    return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function formatTime12(time24) {
    let [h, m] = time24.split(':').map(Number);
    const mer = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')} ${mer}`;
  }
  // Bookings created before end time was added won't have one — fall
  // back to just the start time rather than showing "9:00 AM – ".
  function formatTimeRange(b) {
    if (!b.startTime) return '—';
    return b.endTime ? `${b.startTime} – ${b.endTime}` : b.startTime;
  }

  // Auto-scroll helpers for the booking wizard — once a question is
  // answered, bring the next one into view so the parishioner doesn't
  // have to scroll the booking page manually.
  function scrollToQuestion(id) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function scrollToBookingFooter() {
    const footer = document.getElementById('booking-view').querySelector('.booking-fullscreen-footer');
    if (footer) footer.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }

  client.models.FacilityBooking.observeQuery({ filter: { requesterName: { eq: REQUESTER_NAME } } }).subscribe({
    next: ({ items }) => { myBookings = items; renderBookings(); },
    error: (err) => {
      console.error('Failed to load bookings:', err);
      document.getElementById('bookings-tbody').innerHTML = `<tr><td colspan="6" class="text-center text-red-500 text-sm py-8">Couldn't load bookings.</td></tr>`;
    },
  });

  function renderBookings() {
    const tbody = document.getElementById('bookings-tbody');
    const empty  = document.getElementById('bookings-empty');
    const count   = document.getElementById('bookings-count');

    count.textContent = `${myBookings.length} booking${myBookings.length === 1 ? '' : 's'}`;

    if (myBookings.length === 0) {
      tbody.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    const sorted = myBookings.slice().sort((a, b) => new Date(a.date) - new Date(b.date));

    tbody.innerHTML = sorted.map(b => `
      <tr>
        <td class="font-medium text-gray-900">${escapeHtml(b.facilityName)}</td>
        <td>${formatShortDate(b.date)}</td>
        <td>${escapeHtml(formatTimeRange(b))}</td>
        <td class="text-gray-500">${escapeHtml(b.purpose)}</td>
        <td><span class="badge ${badgeClass[b.status] || 'badge-gray'}">${statusLabel[b.status] || b.status}</span></td>
        <td><div class="booking-row-actions">
          <button type="button" class="btn-view-booking" data-id="${b.id}">View</button>
          ${cancelableStatuses.includes(b.status) ? `<button type="button" class="btn-cancel-booking" data-id="${b.id}">Cancel</button>` : ''}
        </div></td>
      </tr>`).join('');
  }

  document.getElementById('bookings-tbody').addEventListener('click', (e) => {
    const viewBtn = e.target.closest('.btn-view-booking');
    if (viewBtn) { openDetailModal(viewBtn.dataset.id); return; }
    const cancelBtn = e.target.closest('.btn-cancel-booking');
    if (cancelBtn) openCancelModal(cancelBtn.dataset.id);
  });

  renderFacilityGrid();

  const bookingView    = document.getElementById('booking-view');
  const bookingBody    = document.getElementById('booking-fullscreen-body');
  const facilitySummary = document.getElementById('booking-facility-summary');
  const facilitySelect  = document.getElementById('book-facility');
  const eventSelect        = document.getElementById('book-event');
  const otherEventInput    = document.getElementById('book-purpose'); // only shown for "Other"
  // The purpose is the chosen event, or what they typed under "Other". purposeInput keeps
  // the old name so the steps below still read .value and style it the same way.
  const purposeInput = {
    get value() { return eventSelect.value === '__other' ? otherEventInput.value : eventSelect.value; },
    set value(v) { eventSelect.value = v || ''; otherEventInput.value = ''; otherEventInput.classList.add('hidden'); },
    classList: {
      add: (c) => (eventSelect.value === '__other' ? otherEventInput : eventSelect).classList.add(c),
      remove: (c) => { eventSelect.classList.remove(c); otherEventInput.classList.remove(c); },
    },
    addEventListener: (type, fn, opts) => { eventSelect.addEventListener(type === 'input' ? 'change' : type, fn, opts); otherEventInput.addEventListener(type, fn, opts); },
  };
  eventSelect.addEventListener('change', () => {
    const other = eventSelect.value === '__other';
    otherEventInput.classList.toggle('hidden', !other);
    if (other) otherEventInput.focus({ preventScroll: true });
  });
  const attendeesInput      = document.getElementById('book-attendees');
  const notesInput           = document.getElementById('book-notes');

  const bookingDetailModal = document.getElementById('booking-detail-modal');
  const cancelModal          = document.getElementById('cancel-modal');
  let cancelTargetId = null;

  facilitySelect.innerHTML = '<option value="">Choose a facility…</option>' +
    facilities.map(f => `<option value="${f.name}">${f.name}${f.capacity ? ` (up to ${f.capacity} pax)` : ''}</option>`).join('');

  /* --- Booking date + time picker ---
     Facilities are booked in whole-hour blocks between 8:00 AM and
     7:00 PM, for 1–5 hours at a time. The calendar marks a day "Fully
     Booked" (for the currently-selected facility) once every hour in
     that window is already covered by an existing booking; otherwise
     it's "Available". Picking a date shows which hourly slots are
     still open, and duration options are limited to whatever fits
     without hitting 7:00 PM or an already-booked hour. Parishioner
     requests also need at least 3 days' notice, per the booking
     policy note below the form. */
  const BOOKING_DAY_START      = 8;  // 8:00 AM
  const BOOKING_DAY_END        = 19; // 7:00 PM
  const BOOKING_MIN_HOURS      = 1;
  const BOOKING_MAX_HOURS      = 5;
  const BOOKING_MIN_ADVANCE_DAYS = 3;

  function toLocalISODate(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  const todayISO = toLocalISODate();
  const earliestBookableIso = (() => {
    const d = new Date(todayISO + 'T00:00:00');
    d.setDate(d.getDate() + BOOKING_MIN_ADVANCE_DAYS);
    return toLocalISODate(d);
  })();

  function parseTimeToMinutes(time12) {
    const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec((time12 || '').trim());
    if (!m) return null;
    let h = parseInt(m[1], 10);
    const mins = parseInt(m[2], 10);
    const mer = m[3].toUpperCase();
    if (mer === 'PM' && h !== 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    return h * 60 + mins;
  }

  function formatHourLabel(hour) {
    const h = ((hour + 11) % 12) + 1;
    const mer = hour < 12 ? 'AM' : 'PM';
    return `${h}:00 ${mer}`;
  }

  // "Booked" here means booked by anyone parish-wide for this facility,
  // not just this parishioner — myBookings only holds this parishioner's
  // own requests, so a live all-bookings query backs the picker instead.
  let allBookingsForFacility = [];
  let allBookingsSub = null;

  // Parish closures ("No Services" special schedules) block whole days
  let closures = [];
  watchClosures(client, (next) => { closures = next; renderBkCalendar(); renderBkTimeSlots(); });

  function getBookedHours(iso) {
    const blocked = new Set();
    // Cancelled ('declined') bookings no longer hold their hours
    allBookingsForFacility.filter(b => b.date === iso && b.status !== 'declined').forEach(b => {
      const startMin = parseTimeToMinutes(b.startTime);
      if (startMin === null) return;
      const endMin = b.endTime ? parseTimeToMinutes(b.endTime) : startMin + 60;
      const startHour = Math.floor(startMin / 60);
      const endHourExclusive = Math.ceil(endMin / 60);
      for (let h = startHour; h < endHourExclusive; h++) blocked.add(h);
    });
    return blocked;
  }

  function isDayFullyBooked(iso) {
    if (closureOn(iso, closures)) return true;
    const blocked = getBookedHours(iso);
    for (let h = BOOKING_DAY_START; h < BOOKING_DAY_END; h++) {
      if (!blocked.has(h)) return false;
    }
    return true;
  }

  function isoFromPartsBk(y, m, d) {
    return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  let bkCalDate          = new Date(earliestBookableIso + 'T00:00:00');
  let bkSelectedDateIso   = null;
  let bkSelectedStartHour  = null;

  const bkCalGrid        = document.getElementById('bkcal-grid');
  const bkCalMonthLabel   = document.getElementById('bkcal-month-label');
  const bkTimeSlots         = document.getElementById('bktime-slots');
  const bkTimeHint            = document.getElementById('bktime-hint');
  const bkDurationSelect         = document.getElementById('booking-duration');

  // Duration is picked before start time — the range of valid start
  // times (and which of them are actually free) depends on how long
  // the booking runs, so asking for duration first keeps the time
  // list from changing shape underneath the parishioner as they pick.
  bkDurationSelect.innerHTML = Array.from({ length: BOOKING_MAX_HOURS - BOOKING_MIN_HOURS + 1 }, (_, i) => BOOKING_MIN_HOURS + i)
    .map(dur => `<option value="${dur}">${dur} hour${dur === 1 ? '' : 's'}</option>`).join('');
  bkDurationSelect.value = String(BOOKING_MIN_HOURS);

  function renderBkCalendar() {
    const year  = bkCalDate.getFullYear();
    const month = bkCalDate.getMonth();
    bkCalMonthLabel.textContent = bkCalDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

    const firstDay = new Date(year, month, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const facility = facilitySelect.value;

    let html = '';
    for (let i = 0; i < startWeekday; i++) html += `<span class="bkcal-day empty"></span>`;

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = isoFromPartsBk(year, month, day);
      const isTooSoon = iso < earliestBookableIso;
      const isToday = iso === todayISO;
      const isSelected = iso === bkSelectedDateIso;
      const full = facility ? isDayFullyBooked(iso) : false;
      const closure = closureOn(iso, closures);

      html += `
        <button type="button" class="bkcal-day ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''} ${facility ? (full ? 'full' : 'available') : ''}" data-date="${iso}" ${isTooSoon || closure ? 'disabled' : ''}${closure ? ` title="Parish closed: ${escapeHtml(closure.name)}"` : ''}>${day}</button>
      `;
    }

    bkCalGrid.innerHTML = html;
    bkCalGrid.querySelectorAll('.bkcal-day[data-date]').forEach(cell => {
      cell.addEventListener('click', () => {
        bkSelectedDateIso = cell.dataset.date;
        bkSelectedStartHour = null;
        document.getElementById('bkcal-wrap').classList.remove('has-error');
        renderBkCalendar();
        renderBkTimeSlots();
        // Date is the last question on this step — bring the footer's
        // Next button into view rather than a nonexistent "next" field.
        scrollToBookingFooter();
      });
    });
  }

  function renderBkTimeSlots() {
    const facility = facilitySelect.value;

    if (!facility || !bkSelectedDateIso) {
      bkTimeSlots.innerHTML = '';
      bkTimeHint.textContent = 'Select a facility and date to see available times.';
      bkTimeHint.classList.remove('hidden');
      return;
    }

    const closure = closureOn(bkSelectedDateIso, closures);
    if (closure) {
      bkTimeSlots.innerHTML = '';
      bkTimeHint.textContent = `The parish is closed on this date (${closure.name}). Please pick another date.`;
      bkTimeHint.classList.remove('hidden');
      return;
    }

    bkTimeHint.classList.add('hidden');
    const duration = parseInt(bkDurationSelect.value, 10);
    const blocked = getBookedHours(bkSelectedDateIso);
    const lastStart = BOOKING_DAY_END - duration; // last hour a booking of this length can still start

    let html = '';
    for (let h = BOOKING_DAY_START; h <= lastStart; h++) {
      let isBooked = false;
      for (let k = h; k < h + duration; k++) {
        if (blocked.has(k)) { isBooked = true; break; }
      }
      const isSelected = h === bkSelectedStartHour;
      html += `
        <button type="button" class="bktime-slot ${isBooked ? 'booked' : ''} ${isSelected ? 'selected' : ''}" data-hour="${h}" aria-pressed="${isSelected}" ${isBooked ? 'disabled' : ''}>
          <span class="bktime-slot-label">${formatHourLabel(h)}–${formatHourLabel(h + duration)}</span>
          <span class="bktime-slot-status">${isBooked ? 'Booked' : isSelected ? '✓ Your pick' : 'Available'}</span>
        </button>
      `;
    }

    bkTimeSlots.innerHTML = html || `<p class="bkcal-hint">No ${duration}-hour slot is free on this date. Try a shorter duration or another date.</p>`;

    bkTimeSlots.querySelectorAll('.bktime-slot[data-hour]:not(.booked)').forEach(btn => {
      btn.addEventListener('click', () => {
        bkSelectedStartHour = parseInt(btn.dataset.hour, 10);
        bkTimeSlots.classList.remove('has-error');
        renderBkTimeSlots();
        scrollToQuestion('q-purpose');
      });
    });
  }

  // Availability is facility-specific, so re-subscribe to a live,
  // parish-wide query scoped to whichever facility is currently
  // selected — myBookings alone (this parishioner's own requests)
  // isn't enough to know what's already taken.
  function watchFacilityAvailability(facility) {
    if (allBookingsSub) { allBookingsSub.unsubscribe(); allBookingsSub = null; }
    allBookingsForFacility = [];
    if (!facility) { renderBkCalendar(); renderBkTimeSlots(); return; }

    // Booked hours parish-wide, without anyone's details (see public-data.js)
    const watcher = watchTakenSlots('facility', (rows) => {
      allBookingsForFacility = rows.filter(b => b.facilityName === facility);
      renderBkCalendar();
      renderBkTimeSlots();
    });
    allBookingsSub = { unsubscribe: () => watcher.stop() };
  }

  document.getElementById('bkcal-prev').addEventListener('click', () => { bkCalDate.setMonth(bkCalDate.getMonth() - 1); renderBkCalendar(); });
  document.getElementById('bkcal-next').addEventListener('click', () => { bkCalDate.setMonth(bkCalDate.getMonth() + 1); renderBkCalendar(); });

  // Step 1's left column: a short card about the chosen facility, so the
  // space beside the calendar isn't just a dropdown.
  function renderFacilitySummary() {
    const f = facilities.find(x => x.name === facilitySelect.value);
    facilitySummary.classList.toggle('hidden', !f);
    if (!f) { facilitySummary.innerHTML = ''; return; }
    facilitySummary.innerHTML = `
      <div class="booking-facility-summary-bar" style="background-color:${f.barColor};"></div>
      ${f.photo ? `<div class="facility-photo facility-photo-summary"><img src="${f.photo}" alt="${escapeHtml(f.name)}" /></div>` : ''}
      <div class="booking-facility-summary-body">
        <p class="facility-name">${escapeHtml(f.name)}</p>
        <p class="facility-desc">${escapeHtml(f.desc)}</p>
        <div class="facility-meta">
          ${f.capacity ? `<span class="facility-capacity">Up to ${f.capacity} pax</span>` : '<span></span>'}
          <span class="facility-avail-badge ${f.availability}">${f.availability === 'available' ? 'Available' : 'Limited Slots'}</span>
        </div>
      </div>`;
  }

  facilitySelect.addEventListener('change', () => {
    renderFacilitySummary();
    bkSelectedStartHour = null;
    watchFacilityAvailability(facilitySelect.value);
    scrollToQuestion('q-date');
  });

  // Changing the duration keeps the start time already picked (still
  // highlighted, now showing the new end time) as long as it still fits —
  // inside opening hours and not running into someone else's booking.
  bkDurationSelect.addEventListener('change', () => {
    if (bkSelectedStartHour !== null) {
      const duration = parseInt(bkDurationSelect.value, 10);
      const blocked = bkSelectedDateIso ? getBookedHours(bkSelectedDateIso) : new Set();
      let fits = bkSelectedStartHour + duration <= BOOKING_DAY_END;
      for (let k = bkSelectedStartHour; fits && k < bkSelectedStartHour + duration; k++) {
        if (blocked.has(k)) fits = false;
      }
      if (!fits) {
        window.showToast(`${formatHourLabel(bkSelectedStartHour)} doesn't fit a ${duration}-hour booking — please pick another start time.`, true);
        bkSelectedStartHour = null;
      }
    }
    renderBkTimeSlots();
    if (bkSelectedStartHour === null) scrollToQuestion('q-time');
  });

  /* --- Booking wizard: 3 steps (Facility & Date → Details → Confirm) --- */
  let bookingStep = 1;
  const bookingSteps           = document.querySelectorAll('.booking-step');
  const bookingStepIndicators    = document.querySelectorAll('.booking-step-item');
  const bookingBackBtn              = document.getElementById('booking-back');
  const bookingNextBtn                 = document.getElementById('booking-next');
  const bookingConfirmGrid                = document.getElementById('booking-confirm-grid');

  // Phone Back steps back through the wizard; Back on step 1 closes it as before.
  const bookingNav = stepHistory('facility-booking', (s) => goToStep(s));

  function goToStep(step) {
    bookingStep = step;
    bookingSteps.forEach(el => el.classList.toggle('hidden', parseInt(el.dataset.step, 10) !== step));
    bookingStepIndicators.forEach(el => {
      const s = parseInt(el.dataset.stepIndicator, 10);
      el.classList.toggle('active', s === step);
      el.classList.toggle('done', s < step);
    });
    bookingBackBtn.textContent = step === 1 ? 'Cancel' : 'Back';
    bookingNextBtn.textContent = step === 3 ? 'Submit Booking' : 'Next';
    if (step < 3) payChoice = null;
    if (step === 3) renderBookingConfirmation();
    // On small screens the middle area scrolls — start each step at its top.
    bookingBody.scrollTop = 0;
    if (history.state?.bookingPage) bookingNav.moved(step);
  }

  function renderBookingConfirmation() {
    const facility     = facilitySelect.value;
    const purpose         = purposeInput.value.trim();
    const attendees          = attendeesInput.value.trim();
    const notes                 = notesInput.value.trim();
    const duration                 = parseInt(bkDurationSelect.value, 10);
    const startTime24                  = `${String(bkSelectedStartHour).padStart(2, '0')}:00`;
    const endTime24                        = `${String(bkSelectedStartHour + duration).padStart(2, '0')}:00`;

    const fee = bookingFee(facility, duration);
    if (payChoice && (!fee || payChoice.min !== fee.min)) payChoice = null; // the fee changed: ask again
    const feeBlock = !fee ? '' : `
      <div style="grid-column: 1 / -1;"><p class="modal-detail-item-label">Fee</p>
        <p class="modal-detail-item-value">${escapeHtml(fee.label)}</p>
        <p class="text-xs text-gray-600 mt-1">${payChoice?.type === 'paid'
          ? `Payment noted: ${escapeHtml(peso(payChoice.amount))} by ${escapeHtml(payChoice.method)}, transaction no. ${escapeHtml(payChoice.referenceNumber)}. Press Submit Booking to send it.`
          : payChoice?.type === 'parish'
          ? 'You will settle the fee at the parish office. Press Submit Booking to send it.'
          : 'You’ll be asked to pay when you press Submit Booking.'}</p>
      </div>`;

    bookingConfirmGrid.innerHTML = `
      <div><p class="modal-detail-item-label">Facility</p><p class="modal-detail-item-value">${escapeHtml(facility)}</p></div>
      <div><p class="modal-detail-item-label">Date</p><p class="modal-detail-item-value">${formatShortDate(bkSelectedDateIso)}</p></div>
      <div><p class="modal-detail-item-label">Time</p><p class="modal-detail-item-value">${escapeHtml(formatTime12(startTime24))} – ${escapeHtml(formatTime12(endTime24))}</p></div>
      <div><p class="modal-detail-item-label">Duration</p><p class="modal-detail-item-value">${duration} hour${duration === 1 ? '' : 's'}</p></div>
      <div style="grid-column: 1 / -1;"><p class="modal-detail-item-label">Purpose</p><p class="modal-detail-item-value">${escapeHtml(purpose)}</p></div>
      ${attendees ? `<div><p class="modal-detail-item-label">Expected Attendees</p><p class="modal-detail-item-value">${escapeHtml(attendees)}</p></div>` : ''}
      ${notes ? `<div style="grid-column: 1 / -1;"><p class="modal-detail-item-label">Notes</p><p class="modal-detail-item-value">${escapeHtml(notes)}</p></div>` : ''}
      ${feeBlock}
    `;
  }

  /* --- Booking screen ---
     The booking wizard is a full-screen overlay that fits in one screen
     and locks the page behind it. Opening it pushes a #book history
     entry, so the browser's Back button (and the "Back" link) close it. */
  const BOOKING_HASH = '#book';

  function showBookingScreen() {
    bookingView.classList.remove('hidden', 'is-closing');
    document.body.classList.add('booking-screen-open');
    facilitySelect.focus({ preventScroll: true });
  }

  function hideBookingScreen() {
    if (bookingView.classList.contains('hidden')) return;
    document.body.classList.remove('booking-screen-open');
    const finish = () => bookingView.classList.add('hidden');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { finish(); return; }
    bookingView.classList.add('is-closing');
    bookingView.addEventListener('animationend', () => {
      bookingView.classList.remove('is-closing');
      // Reopened mid-animation: keep it open
      if (!document.body.classList.contains('booking-screen-open')) finish();
    }, { once: true });
  }

  function openBookingPage(preSelectFacilityId = null) {
    if (location.hash !== BOOKING_HASH) history.pushState({ bookingPage: true }, '', BOOKING_HASH);
    resetBookingForm(preSelectFacilityId);
    showBookingScreen();
  }

  // Leave via history when we pushed the #book entry, so Back/Forward
  // stay in sync; popstate then swaps the view. Rewinds past any step entries too.
  function closeBookingPage() {
    if (history.state?.bookingPage) history.go(-(bookingNav.leave() + 1));
    else hideBookingPage();
  }

  function hideBookingPage() {
    if (allBookingsSub) { allBookingsSub.unsubscribe(); allBookingsSub = null; }
    hideBookingScreen();
  }

  window.addEventListener('popstate', () => {
    if (location.hash === BOOKING_HASH) {
      if (bookingView.classList.contains('hidden')) { resetBookingForm(); showBookingScreen(); }
    } else {
      bookingNav.leave();
      hideBookingPage();
    }
  });

  function resetBookingForm(preSelectFacilityId = null) {
    facilitySelect.value = '';
    purposeInput.value = '';
    attendeesInput.value = '';
    notesInput.value = '';
    facilitySelect.classList.remove('border-red-400');
    purposeInput.classList.remove('border-red-400');
    document.getElementById('bkcal-wrap').classList.remove('has-error');
    bkTimeSlots.classList.remove('has-error');
    bkCalDate = new Date(earliestBookableIso + 'T00:00:00');
    bkSelectedDateIso = null;
    bkSelectedStartHour = null;
    bkDurationSelect.value = String(BOOKING_MIN_HOURS);
    if (preSelectFacilityId) {
      const f = facilities.find(f => f.id === preSelectFacilityId);
      if (f) facilitySelect.value = f.name;
    }
    renderFacilitySummary();
    watchFacilityAvailability(facilitySelect.value);
    goToStep(1);
  }

  // Closes the detail / cancel dialogs (the booking wizard is a page now).
  function closeModal() {
    bookingDetailModal.classList.add('hidden');
    cancelModal.classList.add('hidden');
    document.body.style.overflow = '';
    cancelTargetId = null;
  }

  function openDetailModal(id) {
    const b = myBookings.find(x => x.id === id);
    if (!b) return;
    const statusBadge = document.getElementById('detail-status-badge');
    statusBadge.textContent = statusLabel[b.status] || b.status;
    statusBadge.className = `badge ${badgeClass[b.status] || 'badge-gray'}`;

    document.getElementById('detail-grid').innerHTML = `
      <div><p class="modal-detail-item-label">Reference no.</p><p class="modal-detail-item-value">${trackingId('booking', b.id)}</p></div>
      <div><p class="modal-detail-item-label">Facility</p><p class="modal-detail-item-value">${escapeHtml(b.facilityName)}</p></div>
      <div><p class="modal-detail-item-label">Date</p><p class="modal-detail-item-value">${formatShortDate(b.date)}</p></div>
      <div><p class="modal-detail-item-label">Time</p><p class="modal-detail-item-value">${escapeHtml(formatTimeRange(b))}</p></div>
      <div><p class="modal-detail-item-label">Purpose</p><p class="modal-detail-item-value">${escapeHtml(b.purpose)}</p></div>`;

    bookingDetailModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function openCancelModal(id) {
    const b = myBookings.find(x => x.id === id);
    if (!b) return;
    cancelTargetId = id;
    document.getElementById('cancel-target-name').textContent = `${b.facilityName} — ${formatShortDate(b.date)}, ${formatTimeRange(b)}`;
    cancelModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  document.getElementById('btn-book').addEventListener('click', () => openBookingPage());
  document.getElementById('btn-empty-book')?.addEventListener('click', () => openBookingPage());
  document.getElementById('booking-page-back').addEventListener('click', closeBookingPage);

  // Landing on the page with #book (e.g. a refresh mid-booking) opens
  // the booking view, with a list entry underneath it to go back to.
  if (location.hash === BOOKING_HASH) {
    history.replaceState(null, '', location.pathname + location.search);
    openBookingPage();
  }

  // Purpose → Attendees → Notes → footer: each optional/required text
  // field chains to the next one once the parishioner has answered it.
  purposeInput.addEventListener('blur', () => {
    if (purposeInput.value.trim()) scrollToQuestion('q-attendees');
  });
  attendeesInput.addEventListener('blur', () => {
    if (attendeesInput.value.trim()) scrollToQuestion('q-notes');
  });
  notesInput.addEventListener('blur', () => {
    if (notesInput.value.trim()) scrollToBookingFooter();
  });

  bookingBackBtn.addEventListener('click', () => {
    if (bookingStep === 1) { closeBookingPage(); return; }
    goToStep(bookingStep - 1);
  });

  document.querySelectorAll('[data-close-modal]').forEach(btn => btn.addEventListener('click', closeModal));
  [bookingDetailModal, cancelModal].forEach(m => m.addEventListener('click', e => { if (e.target === m) closeModal(); }));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

  document.getElementById('cancel-confirm-submit').addEventListener('click', async () => {
    if (!cancelTargetId) return;
    const b = myBookings.find(x => x.id === cancelTargetId);
    try {
      const result = await client.models.FacilityBooking.delete({ id: cancelTargetId });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));
      closeModal();
      window.showToast(`Booking for ${b ? b.facilityName : 'facility'} on ${b ? formatShortDate(b.date) : ''} has been cancelled.`);
    } catch (err) {
      console.error('Failed to cancel booking:', err);
      window.showToast(err.message || "Couldn't cancel the booking.", true);
    }
  });

  bookingNextBtn.addEventListener('click', async () => {
    if (bookingStep === 1) {
      const bkcalWrap = document.getElementById('bkcal-wrap');
      bkcalWrap.classList.remove('has-error');
      let valid = true;
      if (!facilitySelect.value) {
        facilitySelect.classList.add('border-red-400');
        facilitySelect.addEventListener('input', () => facilitySelect.classList.remove('border-red-400'), { once: true });
        facilitySelect.addEventListener('change', () => facilitySelect.classList.remove('border-red-400'), { once: true });
        valid = false;
      }
      if (!bkSelectedDateIso) { bkcalWrap.classList.add('has-error'); valid = false; }
      if (!valid) { window.showToast('Please fill in all required fields.', true); return; }
      goToStep(2);
      return;
    }

    if (bookingStep === 2) {
      bkTimeSlots.classList.remove('has-error');
      const purpose = purposeInput.value.trim();
      let valid = true;
      if (!purpose) {
        purposeInput.classList.add('border-red-400');
        purposeInput.addEventListener('input', () => purposeInput.classList.remove('border-red-400'), { once: true });
        valid = false;
      }
      if (bkSelectedStartHour === null) { bkTimeSlots.classList.add('has-error'); valid = false; }
      if (!valid) { window.showToast('Please fill in all required fields.', true); return; }
      goToStep(3);
      return;
    }

    // Step 3 — confirm & submit
    const facility = facilitySelect.value;
    const purpose     = purposeInput.value.trim();
    const duration       = parseInt(bkDurationSelect.value, 10);
    const startTime24      = `${String(bkSelectedStartHour).padStart(2, '0')}:00`;
    const endTime24            = `${String(bkSelectedStartHour + duration).padStart(2, '0')}:00`;

    // Guard against a race — someone else could have booked this exact
    // slot while the booking page was open (the selection above can go stale
    // if that happens right at submit time, before the live re-render).
    const blockedNow = getBookedHours(bkSelectedDateIso);
    for (let h = bkSelectedStartHour; h < bkSelectedStartHour + duration; h++) {
      if (blockedNow.has(h)) {
        window.showToast('That time was just booked by someone else — please pick another slot.', true);
        bkSelectedStartHour = null;
        goToStep(2);
        renderBkTimeSlots();
        return;
      }
    }

    // The payment wall: pay online, cancel, or settle it at the parish. It opens before the booking is sent.
    const fee = bookingFee(facility, duration);
    if (fee && !payChoice) {
      const answer = await askPayment({
        title: `Pay for ${facility}`, min: fee.min, label: fee.label,
        parishNote: 'Your booking goes to the office without a payment. Your slot is held, and it is confirmed once you settle the fee at the parish office.',
      });
      if (answer.type === 'cancel') return;
      payChoice = { ...answer, min: fee.min };
      renderBookingConfirmation();
      window.showToast(answer.type === 'paid' ? 'Payment noted. Now press Submit Booking.' : 'Okay. Press Submit Booking, and settle the fee at the parish office.');
      return;
    }

    bookingNextBtn.disabled = true;
    try {
      const result = await client.models.FacilityBooking.create({
        requesterName: REQUESTER_NAME,
        facilityName: facility,
        email: currentUser()?.email || undefined, // where booking emails go
        date: bkSelectedDateIso,
        startTime: formatTime12(startTime24),
        endTime: formatTime12(endTime24),
        purpose,
        attendees: attendeesInput.value ? parseInt(attendeesInput.value, 10) : undefined,
        notes: [notesInput.value.trim(), fee && payChoice?.type === 'parish' ? 'Will pay at the parish office.' : ''].filter(Boolean).join('\n') || undefined,
        // Confirmed instantly when there is no fee. With a fee the slot is held as 'pending' until the office checks the payment.
        status: fee ? 'pending' : 'approved',
      });
      if (result.errors) throw new Error(result.errors.map(e => e.message).join('; '));

      let paymentSaved = true;
      if (fee && payChoice?.type === 'paid') {
        try {
          await submitPayment({
            requestType: 'Facility Booking', requestId: result.data?.id, payerName: REQUESTER_NAME,
            amount: payChoice.amount, method: payChoice.method, referenceNumber: payChoice.referenceNumber, note: 'Paid with the booking',
          });
        } catch (payErr) {
          paymentSaved = false;
          console.error('Booking saved, but its payment record was not:', payErr);
          window.showToast(`Your booking was sent, but we couldn’t save the payment record. Please show transaction no. ${payChoice.referenceNumber} to the parish office.`, true);
        }
      }
      const ref = trackingId('booking', result.data?.id);
      payChoice = null;
      closeBookingPage();
      if (paymentSaved) {
        window.showToast(fee
          ? `${facility} is held for ${formatShortDate(bkSelectedDateIso)}, ${formatTime12(startTime24)}–${formatTime12(endTime24)}. The parish office will confirm it once your payment is checked. Reference ${ref}.`
          : `${facility} is booked for ${formatShortDate(bkSelectedDateIso)}, ${formatTime12(startTime24)}–${formatTime12(endTime24)}.`);
      }
    } catch (err) {
      console.error('Failed to submit booking:', err);
      window.showToast(err.message || "Couldn't submit the booking.", true);
    } finally {
      bookingNextBtn.disabled = false;
    }
  });

});