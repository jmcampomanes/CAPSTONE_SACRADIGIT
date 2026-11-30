/* ============================================
   SacraDigit — dates in the parish's own time zone

   `new Date().toISOString().slice(0, 10)` is the date in UTC, so in the
   Philippines (UTC+8) it still shows YESTERDAY from midnight to 8 AM:
   "today's" Masses and requests vanish, a donation lands in last month on
   the 1st, and a certificate gets printed with the wrong "dated" line.
   Use these instead — they read the device's own calendar.
   ============================================ */

const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' for a Date, on the device's own calendar. */
export const localISO = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Today as 'YYYY-MM-DD'. */
export const todayISO = () => localISO(new Date());

/** This month as 'YYYY-MM' — handy for `date.startsWith(monthPrefix())`. */
export const monthPrefix = (d = new Date()) => localISO(d).slice(0, 7);

/** 'YYYY-MM-DD' → a Date at local midnight (new Date('2026-10-25') would be UTC and can read as the day before). */
export function parseISODate(s) {
  const [y, m, d] = String(s || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
}
