/* ============================================
   SacraDigit — sign-in and roles (AWS Cognito)

   Who you are comes from your Cognito account;
   what you can open comes from its group:
     admin   → Head Admin: Admin portal (everything), Media portal
     staff   → Secretary: Admin portal, day-to-day work only —
               no schedule changes, no approving certificate
               requests, no publishing or deleting announcements
               (controls marked .head-admin-only are hidden)
     itech   → Sacra ITech portal
     media   → Media portal
     (none)  → Parishioner — every signed-in person
               can use the Parishioner portal

   Each role's shell script calls guardPage() for
   its portal. The page stays hidden (html.auth-
   pending, set by the <head> snippet) until the
   check passes; otherwise the visitor is sent to
   login.html, the sign-in page (not signed in) or to their own portal
   (signed in, wrong role).

   The signed-in person's name/email/role is also
   cached in localStorage so page scripts can read it
   right away (currentUser()); guardPage() refreshes
   it from Cognito on every page load, and signOut()
   clears it.

   Staying signed in: parishioners stay signed in
   on this device until they log out (or the 30-day
   Cognito refresh token runs out). Admin, staff,
   ITech and media sessions last only until the
   browser is closed — a session cookie marks them,
   and a staff login found without it is signed out.

   Inactivity: every portal page signs out after
   15 minutes with no activity for staff roles and
   30 minutes for parishioners, with a 60-second
   warning first (idle-logout.js).
   ============================================ */

import './amplify-init.js'; // makes sure Amplify is configured first
import { twoFaPassed, markTwoFaPassed, clearTwoFa, twoFactorEnabled, twoFactorReady } from './two-factor.js';
import {
  signIn as cognitoSignIn, signUp as cognitoSignUp, confirmSignUp, resendSignUpCode,
  confirmSignIn, signOut as cognitoSignOut, fetchAuthSession, fetchUserAttributes,
  resetPassword, confirmResetPassword, getCurrentUser,
} from 'aws-amplify/auth';

const CACHE_KEY = 'sacradigit_user';
const STAFF_SESSION_COOKIE = 'sacradigit_staff_session';
const LAST_ACTIVE_KEY = 'sacradigit_last_active'; // idle-logout.js
let justSignedIn = false; // set by signIn()/setNewPassword() on this page load

export const ROLES = {
  admin:       { label: 'Head Admin',        home: 'Sacradigit/dashboard.html' },
  staff:       { label: 'Secretary',         home: 'Sacradigit/dashboard.html' },
  itech:       { label: 'IT Team',           home: 'Sacraitech/itech-dashboard.html' },
  media:       { label: 'Media Team',        home: 'Sacramedia/media-dashboard.html' },
  parishioner: { label: 'Parishioner',       home: 'user/user-dashboard.html' },
  // A parishioner the Head Admin verified as serving the parish (parish-servers.js).
  // It's an extra group on top of being a parishioner — same portal, same sign-in.
  server:      { label: 'Parish Server',     home: 'user/user-dashboard.html' },
};

/** Which roles may open each portal. */
export const PORTAL_ACCESS = {
  admin:       ['admin', 'staff'],
  itech:       ['itech'],
  media:       ['media', 'admin'],
  parishioner: ['parishioner', 'server', 'admin', 'staff', 'itech', 'media'],
};

// When someone is in several groups, their "home" portal follows this order.
const ROLE_ORDER = ['admin', 'itech', 'staff', 'media'];

/* ---------- paths (pages live one folder deep, login.html (sign-in) and index.html (homepage) at the root) ---------- */

function siteRoot() {
  // e.g. /CAPSTONE_SACRADIGIT/Sacradigit/masses.html → /CAPSTONE_SACRADIGIT/
  const parts = window.location.pathname.split('/');
  const known = ['Sacradigit', 'user', 'Sacraitech', 'Sacramedia'];
  const i = parts.findIndex(p => known.includes(p));
  return (i >= 0 ? parts.slice(0, i) : parts.slice(0, -1)).join('/') + '/';
}

export const pageUrl = (rel) => siteRoot() + rel;

/**
 * The `?next=` value from the sign-in URL, but only if it is a path on THIS site.
 * "/\\evil.com" and "//evil.com" both look like paths yet make the browser leave the site,
 * so anything with a backslash, control character or foreign origin is dropped (null).
 */
export function safeNext(next) {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//')) return null;
  if (next.includes('\\') || /[\u0000-\u001f]/.test(next)) return null;
  try {
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : null;
  } catch { return null; }
}
export const homeFor = (role) => pageUrl((ROLES[role] || ROLES.parishioner).home);

// Set once the browser is leaving this page for another one: a check that
// fails then must not hijack that navigation with a trip to the login page.
let leaving = false;
window.addEventListener('pageswap', () => { leaving = true; });
window.addEventListener('pagehide', () => { leaving = true; });
window.addEventListener('pageshow', () => { leaving = false; }); // back/forward cache

function goToLogin() {
  if (leaving) return;
  const next = window.location.pathname + window.location.search;
  window.location.replace(`${pageUrl('login.html')}?next=${encodeURIComponent(next)}`);
}

/* ---------- the signed-in person ---------- */

function roleFromGroups(groups) {
  return ROLE_ORDER.find(r => groups.includes(r)) || 'parishioner';
}

/** { sub, email, firstName, lastName, name, groups, role } or null — synchronous (cached). */
export function currentUser() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || null; } catch { return null; }
}

/** Display name for the signed-in person ('' when not signed in). */
export const currentUserName = () => currentUser()?.name || '';

/** Head Admin only: publishing, deleting, changing schedules. (The Secretary can approve certificate requests too.) */
export const isHeadAdmin = (user = currentUser()) => !!user && (user.groups || []).includes('admin');

/** Verified Parish Server (the 'server' group — see parish-servers.js). */
export const isParishServer = (user = currentUser()) => !!user && (user.groups || []).includes('server');

export function hasRole(user, ...roles) {
  return !!user && roles.some(r => r === 'parishioner' || (user.groups || []).includes(r));
}

/** Reads the account from Cognito and refreshes the cache. Null when not signed in. */
export async function loadUser() {
  // Offline (e.g. the installed app with no signal): keep the last signed-in
  // person so cached pages still open. Nothing is exposed by this — every data
  // call still needs the network and a valid Cognito session.
  // Staff still lose their session when the browser closes (see setStaffSession).
  const offlineUser = () => {
    const u = !navigator.onLine && currentUser();
    return u && (u.role === 'parishioner' || hasStaffSession()) ? u : null;
  };
  if (offlineUser()) return offlineUser();
  try {
    const session = await fetchAuthSession();
    if (!session.tokens) { clearCache(); return null; }
    const payload = session.tokens.accessToken.payload;
    const groups = payload['cognito:groups'] || [];
    let attrs = {};
    try { attrs = await fetchUserAttributes(); } catch { /* offline — keep token data */ }
    const firstName = attrs.given_name || '';
    const lastName = attrs.family_name || '';
    const email = attrs.email || payload.username || '';
    const user = {
      sub: payload.sub,
      email,
      firstName,
      lastName,
      name: [firstName, lastName].filter(Boolean).join(' ') || attrs.name || email.split('@')[0],
      groups,
      role: roleFromGroups(groups),
    };
    if (user.role !== 'parishioner') {
      if (justSignedIn) setStaffSession();
      else if (!hasStaffSession()) {
        // Staff login left over from an earlier browser session — make them sign in again.
        clearCache();
        try { await cognitoSignOut(); } catch { /* already signed out */ }
        return null;
      }
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(user));
    return user;
  } catch (err) {
    // The connection dropped mid-check, or the page was left mid-check (fast
    // sidebar clicks cancel its requests): same as offline, don't sign them out.
    // Amplify keeps the session on such errors; a real sign-out comes back above
    // as a session with no tokens, not as an error.
    const cached = currentUser();
    if (cached && (cached.role === 'parishioner' || hasStaffSession())) return cached;
    clearCache();
    return null;
  }
}

function clearCache() {
  try { localStorage.removeItem(CACHE_KEY); localStorage.removeItem(LAST_ACTIVE_KEY); } catch { /* ignore */ }
  document.cookie = `${STAFF_SESSION_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

// No expiry → the browser drops it when it closes.
function setStaffSession() {
  document.cookie = `${STAFF_SESSION_COOKIE}=1; path=/; SameSite=Lax`;
}

function markActive() {
  justSignedIn = true;
  try { localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now())); } catch { /* storage blocked */ }
}

function hasStaffSession() {
  return document.cookie.split('; ').some(c => c.startsWith(`${STAFF_SESSION_COOKIE}=`));
}

/**
 * Protects a portal page. Call at the top of the portal's shell script.
 * Returns the signed-in user (or never resolves, because it redirects).
 */
export async function guardPage(portal) {
  const allowed = PORTAL_ACCESS[portal] || [];
  // Fast path: nobody cached → straight to login, before the page does anything.
  const cached = currentUser();
  if (!cached) { goToLogin(); return new Promise(() => {}); }
  // Parishioner pages show straight away for a remembered parishioner (see the
  // <head> snippet) while the check below runs — fill in their name now so the
  // sidebar card isn't blank for that second. Data still needs the real session.
  if (cached.role === 'parishioner') {
    const early = () => paintUserCard(cached);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', early); else early();
  }
  const user = await loadUser();
  if (!user) { goToLogin(); return new Promise(() => {}); }
  const ok = allowed.includes('parishioner') || allowed.some(r => user.groups.includes(r));
  if (!ok) { window.location.replace(homeFor(user.role)); return new Promise(() => {}); }
  // Extra sign-in protection: if it's on and this tab hasn't entered the emailed code, go back to the code step.
  if (!twoFaPassed()) {
    let needsCode = false;
    let answered = !twoFactorReady(); // the feature isn't deployed yet: nothing to check
    if (!answered) {
      try { needsCode = await twoFactorEnabled(); answered = true; } catch (err) { console.warn('Extra sign-in protection: check skipped', err); }
    }
    if (needsCode) { goToLogin(); return new Promise(() => {}); }
    // A check that failed (offline, service hiccup) lets this page open but is NOT remembered,
    // so the next page asks again instead of treating the whole tab as cleared.
    if (answered) markTwoFaPassed();
  }
  markRole(user);
  const paint = () => paintUserCard(user);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint); else paint();
  document.documentElement.classList.remove('auth-pending', 'auth-soft');
  // Signed in this tab: the next page hides only <main> (auth-soft) while this check reruns
  try { sessionStorage.setItem('sdAuthOk', '1'); } catch { /* storage blocked */ }
  document.dispatchEvent(new CustomEvent('sacradigit:user', { detail: user }));
  import('./idle-logout.js').then(m => m.startIdleWatch(user)).catch(() => {});
  return user;
}

// <html data-role="…"> — a Secretary (staff without admin) doesn't see .head-admin-only controls.
function markRole(user) {
  document.documentElement.dataset.role = isHeadAdmin(user) ? 'admin' : user.role;
  if (document.getElementById('role-style')) return;
  const style = document.createElement('style');
  style.id = 'role-style';
  style.textContent = 'html[data-role="staff"] .head-admin-only { display: none !important; }';
  document.head.appendChild(style);
}

/** The profile card at the bottom of every portal's sidebar: initials, name, role. */
function paintUserCard(user) {
  const initials = ((user.firstName?.[0] || user.name?.[0] || '') + (user.lastName?.[0] || '')).toUpperCase() || '?';
  const card = document.getElementById('user-menu-btn');
  if (card) {
    const avatar = card.querySelector('span');
    const lines = card.querySelectorAll('p');
    if (avatar) avatar.textContent = initials;
    if (lines[0]) lines[0].textContent = user.name;
    if (lines[1]) lines[1].textContent = (user.role === 'parishioner' && isParishServer(user) ? ROLES.server : ROLES[user.role] || ROLES.parishioner).label;
  }
  const sidebarName = document.getElementById('sidebar-user-name');
  if (sidebarName) sidebarName.textContent = user.name;
  const avatarInitials = document.getElementById('avatar-initials');
  if (avatarInitials) avatarInitials.textContent = initials;
  // Then swap in the photo saved on My Profile, if any (loaded on demand).
  import('./profile-photo.js').then(m => m.paintCardPhoto(user)).catch(() => {});
}

// Every portal's user menu (and the parishioner sidebar) has a "Log Out" item; make it really sign out.
document.addEventListener('click', (e) => {
  const item = e.target.closest('.user-menu-item[data-action="logout"], .sidebar-link[data-action="logout"]');
  if (!item) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  signOut();
}, true);

/* ---------- sign in / sign up / reset ---------- */

export async function signIn(email, password) {
  clearTwoFa(); // a new sign-in always starts without the email-code pass
  const username = email.trim().toLowerCase();
  let res;
  try {
    res = await cognitoSignIn({ username, password });
  } catch (err) {
    // Someone is still signed in on this browser (e.g. stopped at the email-code step, or another
    // account). Cognito refuses a second sign-in, which left the form stuck on "already signed in".
    if (err?.name !== 'UserAlreadyAuthenticatedException') throw err;
    try { await cognitoSignOut(); } catch { /* already gone */ }
    clearCache();
    res = await cognitoSignIn({ username, password });
  }
  if (res.isSignedIn) markActive();
  return res.nextStep?.signInStep || (res.isSignedIn ? 'DONE' : 'UNKNOWN');
}

/** For accounts ITech created with a temporary password. */
export async function setNewPassword(newPassword) {
  const res = await confirmSignIn({ challengeResponse: newPassword });
  if (res.isSignedIn) markActive();
  return res.nextStep?.signInStep || (res.isSignedIn ? 'DONE' : 'UNKNOWN');
}

export async function signUp({ email, password, firstName, lastName }) {
  const res = await cognitoSignUp({
    username: email.trim().toLowerCase(),
    password,
    options: { userAttributes: { email: email.trim().toLowerCase(), given_name: firstName.trim(), family_name: lastName.trim() } },
  });
  return res.nextStep?.signUpStep || 'DONE';
}

export const confirmCode = (email, code) => confirmSignUp({ username: email.trim().toLowerCase(), confirmationCode: code.trim() });
export const resendCode = (email) => resendSignUpCode({ username: email.trim().toLowerCase() });
export const startPasswordReset = (email) => resetPassword({ username: email.trim().toLowerCase() });
export const finishPasswordReset = (email, code, newPassword) =>
  confirmResetPassword({ username: email.trim().toLowerCase(), confirmationCode: code.trim(), newPassword });

export async function isSignedIn() {
  try { await getCurrentUser(); return true; } catch { return false; }
}

export async function signOut() {
  clearCache();
  try { sessionStorage.removeItem('sdAuthOk'); } catch { /* storage blocked */ }
  clearTwoFa();
  try { await cognitoSignOut(); } catch { /* already signed out */ }
  window.location.replace(pageUrl('login.html'));
}

/** Cognito error → a sentence a parishioner can act on. */
export function friendlyAuthError(err) {
  const name = err?.name || '';
  const text = String(err?.message || '');
  // Cognito answers NotAuthorizedException for several different problems; the message tells them apart.
  if (name === 'NotAuthorizedException' && /disabled/i.test(text)) return 'This account has been disabled. Please contact the parish office.';
  if (name === 'NotAuthorizedException' && /attempts exceeded/i.test(text)) return 'Too many attempts. Please wait a few minutes and try again.';
  if (name === 'NotAuthorizedException' && /expired/i.test(text)) return 'Your temporary password has expired. Please ask the parish IT team to send a new invitation.';
  const map = {
    PasswordResetRequiredException: 'You need to reset your password. Use “Forgot password” below.',
    NotAuthorizedException: 'Incorrect email or password.',
    UserNotFoundException: 'Incorrect email or password.',
    UsernameExistsException: 'An account with this email already exists. Try signing in instead.',
    CodeMismatchException: 'That code is not correct. Please check the email and try again.',
    ExpiredCodeException: 'That code has expired. Request a new one.',
    InvalidPasswordException: 'Password must be at least 8 characters with an uppercase letter, a lowercase letter, a number, and a symbol.',
    InvalidParameterException: 'Please check the details you entered.',
    LimitExceededException: 'Too many attempts. Please wait a few minutes and try again.',
    TooManyRequestsException: 'Too many attempts. Please wait a few minutes and try again.',
    UserNotConfirmedException: 'Please confirm your email first — enter the code we sent you.',
    UserAlreadyAuthenticatedException: 'You are already signed in.',
    NetworkError: 'Can’t reach the server. Check your internet connection.',
  };
  return map[name] || err?.message || 'Something went wrong. Please try again.';
}
