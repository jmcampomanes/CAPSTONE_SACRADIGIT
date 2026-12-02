# SacraDigit — Test Scenarios per Tab

Use this to test every tab of the system by hand. Each case lists what to do, the data to type, and what should happen. Mark each **Pass / Fail** and write what you saw when it fails.

---

## Before you start

### Test accounts (one per role)

| Account | Role | Portal | Notes |
|---|---|---|---|
| `admin.test@…` | Head Admin | Admin (`Sacradigit/`) + Media | Can do everything |
| `secretary.test@…` | Secretary (`staff`) | Admin | No schedule changes, no deleting, no publishing |
| `itech.test@…` | IT Team (`itech`) | Sacra ITech | Accounts, storage, logs, backup |
| `media.test@…` | Media Team (`media`) | Media | Announcements, library, livestream |
| `juan.test@gmail.com` | Parishioner | Parishioner (`user/`) | Main tester for requests |
| `maria.test@gmail.com` | Parishioner | Parishioner | Second person, to check privacy |

Use real inboxes you can open, because sign-up, password reset and the sign-in code are sent by email.

### Sample people (use the same ones everywhere)

| Name | Birthdate | Use for |
|---|---|---|
| Juan Santos Dela Cruz | 15 March 1995 | Baptismal / Confirmation certificate |
| Ana Reyes Villanueva | 2 July 2001 | Bride (age 25 on a 2026 wedding) |
| Mark Lopez Garcia | 10 January 2007 | Groom aged 19 → needs parental consent |
| Paolo Cruz Ramos | 5 May 2010 | Groom aged 16 → wedding must be blocked |

### Parish rules used in the expected results (defaults)

| Rule | Value |
|---|---|
| Mass intention | at least ₱50 per intention |
| Vehicle / item / pet blessing | at least ₱200 |
| House blessing / business dedication | at least ₱1,000, only within 5 km of the parish |
| Baptism | ₱700 common (public), ₱3,000 solo (private) |
| Wedding | ₱18,000 total, ₱5,000 down payment |
| Free cancellation | up to 3 days before the event |
| Payment deadline after temporary approval | 3 days |
| Upload limit | 10 MB per file |
| Auto sign-out | 15 min idle (staff), 30 min idle (parishioner), 60-second warning first |

If the Head Admin changed these on **Parish Rules & Fees**, use the new values instead.

### General checks for every tab
Do these quickly on each page, on top of the cases below.
- Page loads without a blank screen or a stuck "Loading…".
- Works on a phone width (rows become cards, the menu opens with ☰).
- Dark mode and Filipino (Settings) don't break the layout.
- The **?** help and "What's on this page?" box show the right text.
- Required fields left empty show a red message, and nothing is saved.

---

# 1. Public pages and sign-in

## 1.1 Homepage (`index.html`)
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| PUB-01 | Homepage loads signed out | Open the site in a private window | Mass times, fees and parish contact show without signing in |
| PUB-02 | Fees match Parish Rules | Compare the fees shown with Parish Rules & Fees | Same amounts |
| PUB-03 | Sign-in link | Press Sign in / Create account | Opens `login.html` |

## 1.2 Create account (Sign up)
| ID | Scenario | Steps / Data | Expected |
|---|---|---|---|
| AUTH-01 | Valid sign-up | First *Juan*, Last *Dela Cruz*, email `juan.test@gmail.com`, password `Sacra@2026`, tick consent | "Account created. Enter the code we emailed you." The confirm-code screen opens |
| AUTH-02 | Weak password | Password `sacra2026` | Checklist stays red for uppercase and symbol; "doesn't meet all the rules" |
| AUTH-03 | Passwords differ | `Sacra@2026` / `Sacra@2027` | "The two passwords don't match." |
| AUTH-04 | Invalid email | `juan.test@` | "Please enter a valid email address." |
| AUTH-05 | Consent not ticked | Leave the privacy box unticked | Box turns red, nothing is sent |
| AUTH-06 | Email already used | Sign up again with `juan.test@gmail.com` | "An account with this email already exists. Try signing in instead." |
| AUTH-07 | Confirm code: wrong | Type `000000` | "That code is not correct…" |
| AUTH-08 | Confirm code: right | Type the 6 digits from the email | Signed in and taken to the parishioner dashboard |
| AUTH-09 | Code with spaces | Paste `123 456` | Spaces are removed automatically; only digits remain |
| AUTH-10 | Resend cooldown | Press "Send a new code" | New email arrives; button shows a 30-second countdown and can't be pressed again until it ends |

## 1.3 Sign in
| ID | Scenario | Steps / Data | Expected |
|---|---|---|---|
| AUTH-11 | Correct sign-in (parishioner) | `juan.test@gmail.com` / `Sacra@2026` | Goes to `user/user-dashboard.html` |
| AUTH-12 | Each role lands in its portal | Sign in as admin, secretary, itech, media | Admin → Admin dashboard, Secretary → Admin dashboard, IT → System Overview, Media → Media dashboard |
| AUTH-13 | Wrong password | Right email, wrong password | "Incorrect email or password." (no hint of which one is wrong) |
| AUTH-14 | Unknown email | `nobody123@gmail.com` | Same message as AUTH-13 |
| AUTH-15 | Disabled account | IT disables Maria (ITECH-ROLES-05), then Maria signs in | "This account has been disabled. Please contact the parish office." |
| AUTH-16 | Too many wrong tries | Wrong password 6+ times | "Too many attempts. Please wait a few minutes…" |
| AUTH-17 | Not yet confirmed | Sign in with an account that skipped the email code | A new code is sent and the confirm screen opens |
| AUTH-18 | Staff invited by IT | Sign in with the temporary password from the invitation email | Asked to set a new password, then enters their portal |
| AUTH-19 | Return to the page you wanted | Signed out, open `…/user/user-donations.html` directly | Sent to sign in; after signing in, lands on Donations |
| AUTH-20 | Wrong role for a page | As a parishioner, open `…/Sacradigit/dashboard.html` | Sent back to the parishioner dashboard |
| AUTH-21 | Safety: outside link blocked | Open `login.html?next=//google.com` and sign in | Lands on your own dashboard, NOT on google.com |
| AUTH-22 | Staff session ends with the browser | Sign in as Secretary, close the whole browser, reopen the portal | Asked to sign in again |
| AUTH-23 | Parishioner stays signed in | Sign in as Juan, close and reopen the browser | Still signed in |
| AUTH-24 | Sign out | User menu → Log Out | Back on the sign-in page; pressing Back doesn't show portal data |

## 1.4 Forgot password
| ID | Scenario | Steps / Data | Expected |
|---|---|---|---|
| AUTH-25 | Reset with a real account | Forgot password → `juan.test@gmail.com` | "If that email has an account, a code is on its way." Code arrives |
| AUTH-26 | Unknown email | `nobody123@gmail.com` | The SAME message as AUTH-25 (it must not reveal that no account exists) |
| AUTH-27 | Wrong code | Type the wrong code, then a valid new password | "That code is not correct…" and you are taken back to the code box |
| AUTH-28 | Successful reset | Right code + `Sacra@2027` twice | "Password changed. You can sign in now." The old password no longer works |

## 1.5 Extra sign-in protection (2FA, email code)
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| 2FA-01 | Turn it on | Profile → Extra sign-in protection → switch on | A code is emailed; typing it turns the switch On with a confirmation message |
| 2FA-02 | Cancel turning on | Switch on, then press Cancel in the code box | Switch goes back to Off |
| 2FA-03 | Sign in asks for code | Sign out, sign in again | After the password, the "enter the code" screen appears; the email shows a masked address like `ju****@gmail.com` |
| 2FA-04 | Letters are rejected | In the code box type `12ab3D` | Only `123` stays (letters, including "D", are removed) |
| 2FA-05 | Wrong code | Type `000000` | Error message, still not signed in |
| 2FA-06 | Right code | Type the emailed code | Enters the portal |
| 2FA-07 | Resend cooldown | Press "Send a new code" | Button counts down 30s before it can be pressed again |
| 2FA-08 | Use a different account | Press "Use a different account" | Signed out, back to the sign-in form |
| 2FA-09 | New tab asks again | While signed in, open the portal in a new tab | Asked for a code again (this is expected for now) |
| 2FA-10 | Turn it off | Switch off, enter the emailed code | Next sign-in doesn't ask for a code |

## 1.6 Idle sign-out
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| IDLE-01 | Staff warning | As Secretary, don't touch anything for 14 minutes | A warning with a 60-second countdown appears |
| IDLE-02 | Stay signed in | Press "Stay signed in" on the warning | Warning closes; still signed in |
| IDLE-03 | Signed out | Ignore the warning | Sent to sign in with "You've been logged out for your security…" |
| IDLE-04 | Parishioner limit | As Juan, idle for 29 minutes | Warning appears at about 29 minutes (30-minute limit) |

---

# 2. Parishioner portal (`user/`)

## 2.1 Dashboard
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| U-DASH-01 | Greeting and name | Sign in as Juan | Name and initials show in the sidebar card |
| U-DASH-02 | Today's Masses | Open between 12:00 midnight and 8:00 AM | Shows **today's** Masses, not yesterday's (date-bug fix) |
| U-DASH-03 | Next up card | Have a scheduled service | The nearest upcoming booking shows with its date |
| U-DASH-04 | Watch Live banner | Media goes live (MEDIA-LIVE-01) | A "Watch Live" banner appears; it disappears when they end the stream |
| U-DASH-05 | Mass check-in | Scan the QR on the church screen (CHECKIN-01) | Check-in confirmed; counts toward badges |

## 2.2 Mass Schedule
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| U-MASS-01 | Weekly times | Open the page | Every day's Mass times; today highlighted |
| U-MASS-02 | Special Mass shows | Admin adds a special Mass (A-MASS-03), pick that date | The special Mass appears on that day |
| U-MASS-03 | Reminder | Set a reminder on a Mass | Saved; can be removed again |

## 2.3 Request a Service (each service page)
Run the general cases on **one blessing, Baptism, and Wedding**, then the service-specific ones.

| ID | Scenario | Steps / Data | Expected |
|---|---|---|---|
| U-SVC-01 | Open a service | Request a Service → Vehicle/Item Blessing | Form opens with fee "at least ₱200", requirements and cancellation terms |
| U-SVC-02 | Required fields | Press Submit with nothing filled | Red messages on each missing field; nothing is saved |
| U-SVC-03 | Pick a slot | Choose a date and time | Full slots can't be picked; closed days (parish closed) are blocked |
| U-SVC-04 | Terms not agreed | Fill everything, leave the terms box unticked | Asked to agree before submitting |
| U-SVC-05 | Pay online, too little | In Payment, type ₱150 for a ₱200 blessing | "The minimum is ₱200." No QR shows |
| U-SVC-06 | Pay online, correct | ₱200 → choose Maya → reference `MAYA123456` → I Have Paid → Submit | Success screen "Request and payment were sent", status "Payment being checked", a reference number |
| U-SVC-07 | Short reference number | Reference `12345` | "Please type the transaction number from your receipt." |
| U-SVC-08 | Pay at the parish | Choose "Pay at the parish instead" → Submit | Success screen says to settle the fee at the parish office |
| U-SVC-09 | House blessing too far | House Blessing, drop the map pin more than 5 km from the parish | Can't submit: "only available within about 5 km" |
| U-SVC-10 | House blessing near | Pin within 5 km, ₱1,000 | Submits normally |
| U-SVC-11 | Baptism type | Baptism → choose Common, then Solo | Fee changes ₱700 → ₱3,000 |
| U-SVC-12 | Wedding, groom under 18 | Groom birthdate 5 May 2010, wedding in 2026 | Blocked: "The law requires both to be at least 18." |
| U-SVC-13 | Wedding, groom 19 | Groom 10 Jan 2007 | Note to bring **parental consent** |
| U-SVC-14 | Wedding, groom 22 | A groom aged 21–24 | Note to bring **parental advice** |
| U-SVC-15 | Wedding self-declaration | Leave "I am the bride or groom" unticked | Can't submit |
| U-SVC-16 | Profile prefill | Have a phone saved on My Profile, open a form | Phone/address prefilled; "save changes to my profile" option shown |
| U-SVC-17 | Upload requirement | Upload a 2 MB PDF birth certificate | Uploaded and listed |
| U-SVC-18 | Upload too big | Upload a 15 MB file | "Please choose a file under 10 MB." |
| U-SVC-19 | Reminder choice | On the success screen, pick "Email" | "Saved. We'll remind you by email the day before." |

## 2.4 Requested Services (My Service Bookings)
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| U-RS-01 | List shows my bookings only | Sign in as Juan, then as Maria | Each sees only their own |
| U-RS-02 | Details | Press View details | Service, date, location, status, payment, reference number |
| U-RS-03 | Cancel early | Booking more than 3 days away → Cancel | Status becomes cancelled; slot freed |
| U-RS-04 | Cancel too late | Booking 2 days away | No cancel button: "It's too late to cancel here. Please call or visit…" |
| U-RS-05 | Reschedule | Booking more than 1 day away → Reschedule → new slot + reason | New date shows; office notified |
| U-RS-06 | Pay after temporary approval | Admin gives temporary approval (A-BLS-03) → Pay now | Payment box opens with the approved amount; status "Payment submitted" after paying |
| U-RS-07 | Missed payment deadline | Temporary approval, don't pay for 3+ days | Shows as Void |
| U-RS-08 | Filter | Open with `?filter=blessing` | Only blessings show |

## 2.5 Request a Certificate + "Verify your details"
| ID | Scenario | Steps / Data | Expected |
|---|---|---|---|
| U-CERT-01 | Pick a certificate | Request a Certificate → Baptismal | Baptismal form opens |
| U-CERT-02 | **Verify your details: match** | Full name *Juan Santos Dela Cruz*, birthdate 15 Mar 1995, baptism date as in the record | The parish's record is shown for you to confirm; confirming submits a request already linked to that record |
| U-CERT-03 | **Verify: one detail wrong** | Same, but birthdate 16 Mar 1995 | No record is shown (no one's data leaks). You're offered the normal form instead |
| U-CERT-04 | **Verify: name only** | Type just the name | Can't search: every field is required |
| U-CERT-05 | **Verify: marriage** | Both spouses' full names + wedding date | Record found only when all three match |
| U-CERT-06 | Future date | Baptism date in 2027 | Date picker doesn't allow a future date |
| U-CERT-07 | Hand-filled form | Use the normal form, fill all fields, submit | Request saved as Pending; appears under My Requests |
| U-CERT-08 | Each certificate type | Repeat U-CERT-07 for Confirmation, First Communion, Marriage | Each opens its own form and saves |

## 2.6 My Requests (certificates)
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| U-MYR-01 | Status tracking | After A-REC-04/06 | Status goes Pending → Approved → Released |
| U-MYR-02 | Cancel a pending request | Open → Cancel request → confirm | Removed: "Baptismal Certificate cancelled." |
| U-MYR-03 | **Watermark on view** | Request released with a system-generated certificate → View Certificate | Opens inside the page with diagonal **"SYSTEM GENERATED"** over the whole certificate, and a footer: "FOR VIEWING ONLY… Viewed by Juan Dela Cruz on <today> · Ref. …" |
| U-MYR-04 | Watermark on download | In the viewer press Download | The saved PNG also has the watermark and footer |
| U-MYR-05 | Scanned certificate | Released request whose file was uploaded by the office (a scan) | Opens in a new tab as-is, with no watermark |
| U-MYR-06 | Viewer controls | Press Esc, or click outside the viewer | Viewer closes; Tab key moves only between Download and Close |
| U-MYR-07 | Privacy | Maria opens My Requests | She doesn't see Juan's requests |

## 2.7 Donations
| ID | Scenario | Steps / Data | Expected |
|---|---|---|---|
| U-DON-01 | Fund totals | Open the page | Each fund shows "₱… raised"; goals show progress bars |
| U-DON-02 | Give by GCash | Give → Sunday Collection → ₱500 → GCash → Next → Confirm | QR with ₱500 filled in; after a reference + I Have Paid: "Thank you!" |
| U-DON-03 | **Maya stays Maya** | Step 2 choose **Maya**, then pay | The payment box opens with Maya already selected; the saved donation's method is **Maya** (check in the admin's Payments to Verify) |
| U-DON-04 | Centavos kept | Type `50.75` | Review shows ₱50.75 (not ₱50) |
| U-DON-05 | Invalid amounts | `0`, `-5`, `abc`, `1e3` | "Tap an amount, or type how much you would like to give…" |
| U-DON-06 | Too large | `2000000` | "For gifts above ₱1,000,000, please visit or call the parish office." |
| U-DON-07 | Cash at the office | Choose cash | Steps tell you to bring the amount to the office, with a reference |
| U-DON-08 | Bank transfer | Choose bank transfer | Account number with a Copy button, plus your reference |
| U-DON-09 | Anonymous | Tick Anonymous | Review shows "Anonymous"; the receipt says "Anonymous Donor" |
| U-DON-10 | Give to a goal | Press "Give to this Goal" on a goal | Opens at step 2 with the goal chosen |
| U-DON-11 | History before verification | Right after giving | In My Giving History with a "Being checked" badge; no Receipt button yet |
| U-DON-12 | Receipt after verification | Admin verifies (A-DON-06) | Receipt button appears; the PDF has the amount in words |
| U-DON-13 | Month total on the 1st | On the 1st of the month, before 8 AM, give ₱100 | Counted in **this** month's total (date-bug fix) |
| U-DON-14 | Save QR | On a phone press "Save QR to phone" | QR image downloads |

## 2.8 Mass Intentions
| ID | Scenario | Steps / Data | Expected |
|---|---|---|---|
| U-MI-01 | Offer an intention | Type *For the soul of Pedro Santos*, choose a Mass, ₱50, pay | Saved; status waiting for payment check |
| U-MI-02 | Below minimum | ₱30 | Refused: at least ₱50 per intention |
| U-MI-03 | Several intentions | 3 intentions in one go | Total at least ₱150; one payment covers all three |
| U-MI-04 | Verified | Admin verifies the payment | Status becomes Scheduled |

## 2.9 Facility Booking
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| U-FAC-01 | Book 5 days ahead | Hall, date 5 days from today, 2:00–4:00 PM | Confirmed right away |
| U-FAC-02 | Too soon | Date tomorrow | Refused: book at least 3 days ahead |
| U-FAC-03 | Clash | Book a time that overlaps an existing booking | The slot shows as taken / can't be booked |
| U-FAC-04 | End before start | 4:00 PM to 2:00 PM | Error, nothing saved |
| U-FAC-05 | Cancel | Cancel your own booking | Removed from the list |

## 2.10 Other parishioner tabs
| ID | Tab | Scenario | Expected |
|---|---|---|---|
| U-ANN-01 | Announcements | Open | Announcements and Updates tabs; tapping a card shows it in full |
| U-ANN-02 | Announcements | Admin unpublishes a post | It disappears for parishioners |
| U-MSG-01 | Messages | Send "Ano po ang requirements sa binyag?" | Appears in the admin's Messages; the reply appears here |
| U-PW-01 | Prayer Wall | Post a prayer request | "Waiting for review"; shown only after the admin approves (A-PW-01) |
| U-PW-02 | Prayer Wall | Post as Anonymous | No name shown anywhere, including to the admin |
| U-PW-03 | Prayer Wall | Press "I prayed for this" on someone's request | Count goes up once; pressing again doesn't double it |
| U-BDG-01 | My Badges | Check in at Mass several times / give | Matching badges appear |
| U-PS-01 | Parish Server | Apply as a Lector | Status Pending until the admin decides (A-SRV-01) |
| U-COL-01 | Columbary | Request a niche online | Request reaches the admin's Columbary page |
| U-REQ-01 | Requirements | Open | Each service's requirements and rules listed |
| U-PROF-01 | My Profile | Change phone to `0917 123 4567`, save | Saved; used to prefill forms |
| U-PROF-02 | My Profile | Upload a profile photo | Shows in the sidebar card |
| U-PROF-03 | My Profile | Change password: wrong current password | Error; the password isn't changed |
| U-PROF-04 | My Profile | Privacy consent | Once ticked and saved, it stays ticked and locked |
| U-SET-01 | Settings | Larger text, dark mode, Filipino | Applied on every page; remembered after reload |
| U-SET-02 | Settings (Filipino) | Switch to Filipino, open Donations | Labels in Filipino; names and typed text are NOT translated |
| U-AST-01 | Parish Assistant | Ask "What time is Mass on Sunday?" | Answers with the real Sunday times |

---

# 3. Admin portal (`Sacradigit/`) — Head Admin and Secretary

## 3.1 Dashboard
| ID | Scenario | Expected |
|---|---|---|
| A-DASH-01 | Open as Head Admin | Counts of pending requests, today's Masses, recent activity |
| A-DASH-02 | Open between 12:00 midnight and 8:00 AM | "Today" items are for today (date-bug fix) |
| A-DASH-03 | Sidebar as Secretary | Head-Admin-only links (e.g. Attendance, Parish Info, Parish Rules) are hidden |
| A-DASH-04 | Find a person | Top bar Find → *Dela Cruz* | Shows Juan's requests, services and records |

## 3.2 Record Requests (certificates)
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| A-REC-01 | New request arrives | Juan submits U-CERT-07 | Appears as Pending without refreshing |
| A-REC-02 | Open and check | Open the request | All details Juan typed; a linked record if it was verified |
| A-REC-03 | Reject | Reject with reason "Wrong baptism date" | Status Rejected; Juan sees the reason |
| A-REC-04 | Approve + generate | Approve → Generate Certificate | Certificate preview; the "Dated" line is **today's local date** |
| A-REC-05 | Save official copy before release | Press Save as Official Copy while not Released | "Will be saved as the official copy once the request is marked Released" |
| A-REC-06 | Release + official copy | Mark Released → Save as Official Copy | "Official copy saved — visible to the parishioner"; then do U-MYR-03 |
| A-REC-07 | Walk-in request | Add a request for a walk-in | Saved without a parishioner account |
| A-REC-08 | Bulk select | Select several pending → bulk action | Only the selected ones change |
| A-REC-09 | Secretary rights | As Secretary: approve, generate, release | Allowed (Secretary can approve certificate requests) |

## 3.3 Digital Archives
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| A-ARC-01 | Search | Search *Dela Cruz* | Matching records only |
| A-ARC-02 | Upload a scan | Upload a JPG/PDF of a baptism record with name and date | New record with its file; View opens the file |
| A-ARC-03 | Add by hand | New Record → name, type, date | Saved |
| A-ARC-04 | Duplicate warning | Add the same person, type and date again | Warned it may be a duplicate |
| A-ARC-05 | Scanner (OCR) | Scan a paper record | Fields filled from the scan for you to check |
| A-ARC-06 | Delete as Secretary | Secretary tries to delete | "Only the Head Admin can delete records." |
| A-ARC-07 | **Delete → Recycle Bin** | Head Admin deletes a record | Message says it moves to the Recycle Bin for 30 days; toast "Record moved to the Recycle Bin."; it appears in Recycle Bin (A-BIN) |
| A-ARC-08 | Bulk delete | Select 3 → Delete | "3 records moved to the Recycle Bin." |

> If the backend's ArchivedItem update isn't deployed yet, A-ARC-07/08 show "This can't be undone" and delete for good. That is expected until then.

## 3.4 Masses / Special Schedules
| ID | Scenario | Expected |
|---|---|---|
| A-MASS-01 | Head Admin edits the weekly schedule | Parishioner Mass Schedule updates |
| A-MASS-02 | Secretary opens Masses | Can view, can't change the schedule |
| A-MASS-03 | Add a special Mass (e.g. 24 Dec, 10:00 PM, Christmas Eve) | Shows on the calendar and to parishioners |
| A-MASS-04 | Print the schedule | Print layout is clean |
| A-SS-01 | Add "Simbang Gabi" 16–24 Dec | Shows on the calendar |
| A-SS-02 | "No Services (Parish Closed)" on a date | Parishioners can't book services that day |
| A-SS-03 | Cancel a special schedule | Moves to the Cancelled tab and can be restored |
| A-SS-04 | Delete a cancelled schedule | Wording mentions the Recycle Bin (when it's on); the schedule appears in the bin |

## 3.5 Blessings / Schedule Offers / Walk-in
| ID | Scenario | Expected |
|---|---|---|
| A-BLS-01 | New blessing request arrives | Shows as Pending with the map pin and contact details |
| A-BLS-02 | Approve | Status Scheduled; parishioner emailed |
| A-BLS-03 | Temporary approval with an amount | Parishioner sees "Pay now" with a deadline 3 days away (or the day before the event, if sooner) |
| A-BLS-04 | Reschedule with a reason | Parishioner sees the new date and the reason |
| A-BLS-05 | Decline with a reason | Parishioner sees Declined and the reason |
| A-BLS-06 | Walk-in booking | Booked for someone without an account |
| A-SO-01 | Schedule Offers: booking already scheduled arrives | Listed as Scheduled; reschedule/cancel possible |
| A-SO-02 | Public Baptism Dates: add a date | Families can pick it on the Baptism form (Common) |

## 3.6 Mass Intentions (admin)
| ID | Scenario | Expected |
|---|---|---|
| A-MI-01 | Add a walk-in intention, ₱100 | Saved as already paid |
| A-MI-02 | Print intentions for a Mass | List of names for that Mass |
| A-MI-03 | Cancel with a reason | Parishioner sees Cancelled and the reason |

## 3.7 Donations (admin)
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| A-DON-01 | Stat cards | Open | This week, this month, donors this month |
| A-DON-02 | 7-day chart | View graph | 7 bars ending **today** (not yesterday, even before 8 AM) |
| A-DON-03 | Filters | Search *Juan*, method GCash, fund Building | Only matching rows; Clear resets |
| A-DON-04 | Centavos | A ₱50.75 donation | Shown as ₱50.75 |
| A-DON-05 | **CSV export safety** | Make a donor named `=HYPERLINK("http://x")`, export, open in Excel | Shown as plain text, NOT a clickable formula |
| A-DON-06 | Verify a payment | Payments to Verify → Verify | Donation counted; parishioner gets a Receipt button |
| A-DON-07 | Reject a payment | Reject | Parishioner sees "Not found" |
| A-DON-08 | Duplicate reference | Two payments with the same reference | Warning "This transaction number was used on another payment." |
| A-DON-09 | New goal | Name *New Church Bell*, target ₱10,000 | Goal card with 0%; parishioners can give to it |
| A-DON-10 | Goal without target | Target empty or 0 | "Enter a target amount greater than 0." |
| A-DON-11 | Close a goal | Close Goal… with reason "Drive finished" | Hidden from parishioners; kept in reports |
| A-DON-12 | Delete a goal | Delete… | Recycle Bin wording; goal appears in the bin; donations stay |
| A-DON-13 | Secretary limits | As Secretary | No Close/Edit/Delete on goals |
| A-DON-14 | Rename a goal | Rename *New Church Bell* → *Church Bell Fund* | Progress amount stays the same (after the backend goal-id update) |

## 3.8 Facility Booking / Ministry Bookings
| ID | Scenario | Expected |
|---|---|---|
| A-FAC-01 | Calendar shows taken times | Juan's booking (U-FAC-01) appears |
| A-FAC-02 | Add a booking for the office | Saved; the slot is taken for parishioners |
| A-FAC-03 | Cancel a booking | Removed; requester emailed if they have an email |
| A-MIN-01 | Ministry booking by a verified Parish Server | Verified automatically, no fee |
| A-MIN-02 | Unknown person | Waits for the Head Admin's word |

## 3.9 Communications
| ID | Tab | Scenario | Expected |
|---|---|---|---|
| A-ANN-01 | Announcements | Write and publish "Christmas Mass Schedule" | Visible to parishioners |
| A-ANN-02 | Announcements | Secretary writes one | Saved but can't publish (goes to review) |
| A-ANN-03 | Announcements | Unpublish | Hidden from parishioners, kept for admins |
| A-ANN-04 | Announcements | Delete | Dialog says it moves to the Recycle Bin; button reads "Move to Recycle Bin" |
| A-MSG-01 | Messages | Reply to Juan (U-MSG-01) | Juan sees it; the unread badge clears |
| A-PW-01 | Prayer Wall | Approve / reject pending prayers | Approved ones appear on the wall; anonymous ones never show a name |
| A-BDG-01 | Badges | Create a custom badge, award it to Juan | Shows on Juan's My Badges |
| A-PI-01 | Parish Info | Change office hours | Homepage and Parish Assistant use the new hours |

## 3.10 Records & reports (Head Admin)
| ID | Tab | Scenario | Expected |
|---|---|---|---|
| A-COL-01 | Columbary | Click a free niche → reserve → record a payment | Niche marked taken; balance shown |
| A-COL-02 | Columbary | Delete a payment entered by mistake | Wording mentions the Recycle Bin |
| A-SRV-01 | Parish Servers | Approve Juan's application | Approved for one year; Juan becomes a Parish Server |
| A-ATT-01 | Attendance | After a few check-ins | Charts of busiest Masses, days and times |
| A-FAM-01 | Families | Open a family | Couple and children with their records |
| A-STAT-01 | Statistics | Press a month | Events for that month with dates and priests |
| A-PAY-01 | Payment Reports | Filter by status Verified | Only verified payments; totals match Donations |
| A-RULE-01 | Parish Rules & Fees | Change the blessing minimum to ₱250 | Service forms and homepage show ₱250 |
| A-RULE-02 | Parish Rules & Fees | Secretary opens it | View only |
| A-ROLE-01 | Roles & Access | Open | Table of what each role can do, including the "Recycle Bin (deleted items)" row |
| A-AUD-01 | Audit Log | Edit Juan's record | Entry with who, when, and old → new values |
| A-AUD-02 | Audit Log | Delete a record | Entry ends with "moved to the Recycle Bin" |
| A-AUD-03 | Audit Log | Export CSV | File downloads with one row per change |
| A-PRO-01 | Profile | Change photo and password; see own activity | Saved; activity listed |

## 3.11 Recycle Bin (admin) — needs the backend ArchivedItem update
| ID | Scenario | Steps | Expected |
|---|---|---|---|
| A-BIN-01 | Not switched on yet | Open before the backend update | Yellow notice "The Recycle Bin isn't switched on yet." |
| A-BIN-02 | Deleted item appears | Delete an announcement, open Recycle Bin | Listed with type, who deleted it, when, and "30 days left" |
| A-BIN-03 | What was saved | Open "What was saved" | The record's main details |
| A-BIN-04 | Restore | Restore → confirm | "Restored." The announcement is back exactly as before (same content, same links) |
| A-BIN-05 | Delete permanently | Delete permanently → confirm | "Deleted permanently." Gone from the bin |
| A-BIN-06 | Empty the bin | Empty Recycle Bin → type `EMPTY` | All removed; typing anything else keeps the button blocked |
| A-BIN-07 | Secretary rights | Open as Secretary | Can Restore; no Delete permanently and no Empty button |
| A-BIN-08 | Search and filter | Search a name; filter type "Announcement" | Only matching items |
| A-BIN-09 | 30-day expiry | Item whose 30 days have passed (or set `purgeAfter` in the past in the database) | No longer listed; removed automatically |
| A-BIN-10 | Few days left | Item with 3 days or less | Red "3 days left" badge |
| A-BIN-11 | Parishioner cancel isn't archived | Juan cancels his own request | Does NOT appear in the bin |

---

# 4. Sacra ITech portal (`Sacraitech/`)

| ID | Tab | Scenario | Expected |
|---|---|---|---|
| IT-DASH-01 | System Overview | Open | Storage, accounts and recent activity summary |
| IT-ROLES-01 | Roles & Access | Add a staff account: *Liza Mendoza*, `liza.test@…`, Secretary | "Account created" and an invitation email with a temporary password |
| IT-ROLES-02 | Roles & Access | Invalid email `liza@` | "Please enter a first name, last name, and a valid email." |
| IT-ROLES-03 | Roles & Access | Change Juan to Media Team | Confirmation explains the access; takes effect on his next sign-in |
| IT-ROLES-04 | Roles & Access | Try to change your own role | Not offered: "Ask another IT member to change your own access" |
| IT-ROLES-05 | Roles & Access | Disable Maria | Maria can't sign in (AUTH-15); Enable restores access |
| IT-ROLES-06 | Roles & Access | **Last Head Admin** — with only one active Head Admin, try to change them to Secretary or disable them | Blocked: "…is the only active Head Admin. Make someone else Head Admin first…" |
| IT-ROLES-07 | Roles & Access | Role notes: add, edit, delete a note | Saved; deleting doesn't change anyone's access |
| IT-LOG-01 | Activity Logs | Filter action "Delete", date range this week | Only matching entries |
| IT-LOG-02 | Activity Logs | Export CSV | File downloads |
| IT-PI-01 | Parish Info | Edit phone number | Same change shows on the admin Parish Info |
| IT-SCH-01 | Service Schedules | Change House Blessing to Saturdays 9:00 AM, capacity 2 | New bookings only offer those slots; old bookings kept |
| IT-SCH-02 | Service Schedules | Turn a service off | Parishioners can't book it |
| IT-CLD-01 | Cloud Access | Upload a file to a folder | Listed; Open shows it |
| IT-CLD-02 | Cloud Access | Delete a file | With the bin on: "moves to the Recycle Bin… 30 days"; with it off: you must type the file name |
| IT-STO-01 | Storage | Run the consistency check | Lists records with missing files and files nothing points to |
| IT-BAK-01 | Data Backup | Download everything | One JSON file with every module |
| IT-BAK-02 | Data Backup | Download one module | JSON with only that module |
| IT-BIN-01 | Recycle Bin | Delete a Cloud file, then Restore it | File row back AND the file still opens (it was kept in storage) |
| IT-BIN-02 | Recycle Bin | Delete permanently a deleted Cloud file | The stored file is removed too (unless an archive record still uses it) |
| IT-BIN-03 | Recycle Bin | IT can Restore, Delete permanently and Empty | All three buttons present |

---

# 5. Media portal (`Sacramedia/`)

| ID | Tab | Scenario | Expected |
|---|---|---|---|
| MED-DASH-01 | Dashboard | Open as Media | Upcoming posts, coverage requests, livestream status |
| MED-ANN-01 | Announcements | Write, keep as draft, then publish | Draft hidden from parishioners until published |
| MED-ANN-02 | Announcements | Unpublish / archive | Hidden from parishioners |
| MED-CAL-01 | Content Calendar | Add a 20 Dec Facebook post entry | Listed by date with platform and status |
| MED-CAL-02 | Content Calendar | Remove an entry | Wording mentions the Recycle Bin (when on) |
| MED-COV-01 | Event Coverage | Add a request, approve one, reject one with a reason | Statuses update for the whole team |
| MED-LIVE-01 | Livestream | Choose Facebook, paste a link, Go live | Parishioners see "Watch Live" (U-DASH-04); End removes it |
| MED-LIVE-02 | Livestream | Go live with no link | Refused until a link is pasted |
| MED-LIB-01 | Media Library | Upload a photo | Shown to the team and in IT's Cloud Access → Media Library |
| MED-LIB-02 | Media Library | Remove a photo | With the bin on: "moved to the Recycle Bin" and the file is kept |
| MED-TPL-01 | Post Templates | Create, use and delete a template | Saved; delete wording mentions the Recycle Bin (when on) |
| MED-PERM-01 | Access | Media opens `Sacradigit/dashboard.html` | Sent back to the Media portal |

---

# 6. Mass check-in (QR)
| ID | Scenario | Expected |
|---|---|---|
| CHECKIN-01 | Admin opens the check-in display for a Mass; Juan scans the QR | Juan checked in; counted in Attendance |
| CHECKIN-02 | Juan scans twice | Counted once |
| CHECKIN-03 | Scan after the check-in window closes | Refused |

---

# 7. Cross-checks (things that must agree)
| ID | Check | Expected |
|---|---|---|
| X-01 | Parishioner pays a donation → admin verifies → Payment Reports | The same amount appears in all three |
| X-02 | Parish Rules fee change | Homepage, service form, and payment wall all show the new fee |
| X-03 | Delete → Audit Log → Recycle Bin → Restore | Log shows the delete and the restore; the record is back |
| X-04 | Juan vs Maria | Neither can see the other's requests, donations, bookings or messages |
| X-05 | Secretary vs Head Admin | The Secretary never sees Delete, Publish, schedule changes or Parish Rules editing |
| X-06 | Phone layout | Every page above is usable at phone width |
| X-07 | Filipino | The new Recycle Bin, certificate viewer and sign-in messages appear in Filipino |

---

## Result log

| ID | Tester | Date | Pass/Fail | What happened (if Fail) |
|---|---|---|---|---|
| | | | | |
