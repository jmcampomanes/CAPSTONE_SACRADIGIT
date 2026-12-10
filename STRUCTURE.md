# SacraDigit — Folder Guide

HTML pages stay where they are, so page URLs never change.
Each folder keeps its scripts in `js/` and its styles in `css/`.

```
index.html, login.html, home.html   Public landing page and sign-in
landing/                            Scripts + styles for index.html and login.html

shared/                             Used by more than one portal
  js/                               auth, amplify-init, toast, ui-prefs, i18n-fil, pwa, ...
    assistant/                      Parish Assistant chat (AI)
    notifications/                  Bell notifications
    sacred-art.js                   Rotating sacred art (all portals)
    portal-profile.js               "My Profile" for the ITech and Media portals
  css/                              theme-dark, accessibility, detail-table, service-schedule, ...

Sacradigit/                         Admin + Secretary portal (pages *.html)
  js/                               Page scripts (dashboard.js, masses.js, ...)
    scanner/                        Document scanner (OCR)
  css/                              Page styles
user/                               Parishioner portal (pages *.html)
  js/                               Page scripts
  css/                              Page styles
    page-accents.css                Header colour of every Request a Service /
                                    Request a Certificate page (<html data-page="...">)
Sacraitech/                         IT team portal (pages + js/ + css/)
Sacramedia/                         Media team portal (pages + js/ + css/)

sacradigit-images/                  Images
public/                             Copied as-is to the site root (sw.js, manifest, offline page)
tools/                              Dev tools (dark theme builder, special masses import, mock community data)
server/                             Back-end helpers (AI chat proxy, email notifier,
                                    ai-ocr: local PaddleOCR + Qwen2.5-VL document reader — see its README)
ocr/, loading screen test/          Experiments, not linked from the portals
amplify_outputs.json                Amplify backend config (keep at the root)
```

## Where to edit

| To change...                              | Edit                                      |
|-------------------------------------------|-------------------------------------------|
| An admin page `Sacradigit/masses.html`    | `Sacradigit/js/masses.js`, `Sacradigit/css/masses.css` |
| A parishioner page `user/user-donations.html` | `user/js/user-donations.js`, `user/css/user-donations.css` |
| Any Request a Service form                | `user/js/service-request-page.js` (the page only passes its service key) |
| Any Request a Certificate form            | `user/js/certificate-request-page.js`     |
| Fees, parish address, map pin, time limits | `shared/js/parish-rules.js` (defaults), or Parish Rules & Fees in the admin portal |
| Baptism and wedding rules                 | `shared/js/sacrament-rules.js` (homepage, portal and checklist read it) |
| Public / private baptism                  | `shared/js/public-baptism.js`             |
| Who can do what                           | `shared/js/permissions.js` (and the backend, see BACKEND_CHANGES.md) |
| Request statuses, void, distance fee      | `shared/js/request-status.js`             |
| Payments and the QR box                   | `shared/js/payments.js`, `shared/js/payment-box.js` |
| Wedding age and booking rules             | `shared/js/wedding-rules.js`              |
| Announcement review                       | `shared/js/announcement-review.js`        |
| Consent text                              | `shared/js/consent.js`                    |
| Backend work still to deploy              | `BACKEND_CHANGES.md`                      |
| Sign-in, roles, redirects                 | `shared/js/auth.js`                       |
| Extra sign-in protection (email code)     | `shared/js/two-factor.js`, `landing/login.js` (server side: BACKEND_CHANGES.md C3) |
| Deleted items and the 30-day archive      | `shared/js/recycle-bin.js` (rules), `shared/js/recycle-bin-view.js` (page); pages `Sacradigit/recycle-bin.html`, `Sacraitech/itech-recycle-bin.html` (BACKEND_CHANGES.md C1) |
| "SYSTEM GENERATED" watermark on certificates | `shared/js/cert-watermark.js`, opened from `user/js/user-my-requests.js` |
| Today's date / this month (parish time)   | `shared/js/local-date.js` — never use `toISOString().slice(0, 10)` for a calendar date |
| Priest choice after the schedule (Request a Service and walk-ins) | `shared/js/priest-picker.js`; the priest list is in Parish Rules & Fees (`shared/js/parish-rules.js`) |
| Priest's own offering for off-site services | `priestOffering()` in `shared/js/parish-rules.js` |
| Prayer Wall bad-word filter | `shared/js/profanity.js` |
| Kids / age counts at Mass check-in | `shared/js/checkin-companions.js` (backend: `BACKEND_PROMPT_PRIEST_WAKE_ATTENDANCE.md`) |
| Dark mode                                 | run `node tools/build-dark-theme.mjs` (writes `shared/css/theme-dark.css`) |
