/* ============================================
   SacraDigit Admin — "What can I do here?" box at the
   top of each admin page (started by dashboard.js; the
   box itself is ../../shared/js/page-info.js, shared with every
   portal). The page's main buttons sit on its right.
   The Dashboard keeps its welcome banner instead.
   ============================================ */

import { mountPageInfo as mount } from '../../shared/js/page-info.js';

const PAGE_INFO = {
  'statistics.html': {
    title: 'What’s on this page?',
    text: 'How many events the parish held each month, with their dates and priests. Press a month to see its events.',
  },
  'audit-log.html': {
    title: 'What’s on this page?',
    text: 'Who added, edited, deleted or opened a parishioner’s archive record, certificate request or profile, and exactly which details changed. Pick an account to see only its changes, and export the list as a CSV.',
  },
  'recycle-bin.html': {
    title: 'What’s on this page?',
    text: 'Everything staff deleted in the last 30 days. Restore an item to put it back exactly as it was, or delete it permanently to remove it right away. Anything left here for 30 days is removed automatically.',
  },
  'families.html': {
    title: 'What’s on this page?',
    text: 'Every family the records show: couples from marriage records, and children linked to the parents named on certificate requests. Open a family to see its people and their records.',
  },
  'payment-reports.html': {
    title: 'What’s on this page?',
    text: 'Every payment recorded, by request, method, status and date. Only verified payments count as received.',
  },
  'parish-rules.html': {
    title: 'What’s on this page?',
    text: 'The fees, address, map pin and time limits every page uses. Change them here and the homepage, forms and checklists all update.',
  },
  'roles-access.html': {
    title: 'What’s on this page?',
    text: 'What each role can see and do, side by side. To change someone’s role, ask the IT team.',
  },
  'record-requests.html': {
    title: 'What’s on this page?',
    text: 'Certificate requests from parishioners and walk-ins. Open one to check it, approve it, and generate the certificate; mark it released once it’s picked up.',
  },
  'digital-archives.html': {
    title: 'What’s on this page?',
    text: 'Every digitized sacramental record. Search to find one, scan or upload a paper record, or add a new record by hand.',
  },
  'mass-intentions.html': {
    title: 'What’s on this page?',
    text: 'Mass intentions and offerings from parishioners and walk-ins. Add one for a walk-in, and print the intentions for each Mass.',
  },
  'masses.html': {
    title: 'What’s on this page?',
    text: 'The weekly Mass schedule and special Masses. Switch to the calendar to see a whole month, or print the schedule.',
  },
  'special-schedules.html': {
    title: 'What’s on this page?',
    text: 'Seasonal and special liturgical schedules, like Simbang Gabi. Add one, or switch to the calendar to see them by month.',
  },
  'blessings.html': {
    title: 'What’s on this page?',
    text: 'House blessings, business dedications and other blessing requests. Approve or reschedule them, and book one for a walk-in.',
  },
  'schedule-offers.html': {
    title: 'What’s on this page?',
    text: 'Parishioners book the parish’s fixed schedule slots directly, so bookings arrive here already scheduled. Reschedule or cancel one if the parish can’t honour it. Use Public Baptism Dates to announce the dates families can join.',
  },
  'facility-booking.html': {
    title: 'What’s on this page?',
    text: 'Bookings for parish rooms, halls and chapels. Check what’s taken in the calendar, add a booking, or cancel one.',
  },
  'parish-servers.html': {
    title: 'What’s on this page?',
    text: 'Parishioners who serve the parish ask here to be verified as Parish Servers. Read their answers, then approve or decline. Approval lasts a year.',
  },
  'ministry-bookings.html': {
    title: 'Who can book here?',
    text: 'People who serve the parish use its rooms with no fee. Type their name: verified Parish Servers, anyone on the Ministry Roster, and anyone the Head Admin vouched for in the last 6 months are verified automatically. Anyone else needs the Head Admin’s word.',
  },
  'donations.html': {
    title: 'What’s on this page?',
    text: 'Parish donations, collections and giving goals. See the last 7 days in a chart, set a new goal, or export a report.',
  },
  'columbary.html': {
    title: 'What’s on this page?',
    text: 'Niches, reservations, payments and inurnments. Click a niche on the map to reserve it, record a payment, or see who rests there.',
  },
  'attendance.html': {
    title: 'What’s on this page?',
    text: 'From the QR check-ins at Mass: which Masses fill up, how attendance changes over time, and the busiest days and times.',
  },
  'badge-maker.html': {
    title: 'What are badges?',
    text: 'Badges parishioners earn automatically from their records, or that you give by hand for a special honor. They show up on each parishioner’s My Badges page.',
  },
  'prayer-wall.html': {
    title: 'What’s on this page?',
    text: 'Prayer requests waiting for review before they appear on the wall. Anonymous requests never show a name, not even here.',
  },
  'announcements.html': {
    title: 'What’s on this page?',
    text: 'Parish-wide announcements for parishioners. Write a new one, or edit and remove the ones already published.',
  },
  'messages.html': {
    title: 'Who answers here?',
    text: 'Questions from parishioners. The Head Admin and the Secretary both see and answer every conversation.',
  },
  'parish-info.html': {
    title: 'What’s on this page?',
    text: 'The parish’s address, office hours and contact details. The Parish Assistant uses them to answer parishioners’ questions.',
  },
  'profile.html': {
    title: 'What’s on this page?',
    text: 'Your account details, password and photo, and a record of your activity in the portal.',
  },
};

export const mountAdminPageInfo = (pageFile) => mount(pageFile, PAGE_INFO, { portal: 'admin', withStyles: true });
