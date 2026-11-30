/* ============================================
   SacraDigit — Sign in / Create account
   One page for every role; after signing in,
   each person goes to their own portal (or back
   to the page they were trying to open, if
   their role is allowed there).
   ============================================ */

import {
  signIn, signUp, confirmCode, resendCode, startPasswordReset, finishPasswordReset,
  setNewPassword, signOut, loadUser, homeFor, isSignedIn, friendlyAuthError, safeNext, PORTAL_ACCESS,
} from '../shared/js/auth.js';
import {
  twoFaPassed, markTwoFaPassed, twoFactorEnabled, twoFactorReady, sendTwoFactorCode, checkTwoFactorCode, cleanCode, startCooldown,
} from '../shared/js/two-factor.js';
import { initUiPrefs } from '../shared/js/ui-prefs.js';
import { portalHandoff } from '../shared/js/motion.js';
import { notifySignupCode, notifyPasswordReset } from '../shared/js/email-notify.js';
import '../shared/js/sacred-art.js';
import { consentBoxHtml, queueConsent } from '../shared/js/consent.js';

const $ = (id) => document.getElementById(id);
const views = [...document.querySelectorAll('.lg-view')];
const alertEl = $('lg-alert');
let pendingEmail = '';   // email waiting for a confirmation / reset code
let pendingPassword = ''; // so we can sign straight in after confirming

initUiPrefs();

/* ---------- where to go after signing in ---------- */
const PORTAL_OF = { Sacradigit: 'admin', Sacraitech: 'itech', Sacramedia: 'media', user: 'parishioner' };

function destinationFor(user) {
  // safeNext() drops anything that could leave this site ("/\evil.com" passes a plain startsWith('/') check).
  const next = safeNext(new URLSearchParams(window.location.search).get('next'));
  if (next) {
    const folder = Object.keys(PORTAL_OF).find(f => next.includes(`/${f}/`));
    const portal = folder && PORTAL_OF[folder];
    const allowed = portal && PORTAL_ACCESS[portal];
    if (allowed && (allowed.includes('parishioner') || allowed.some(r => user.groups.includes(r)))) return next;
  }
  return homeFor(user.role);
}

/* Extra sign-in protection: when it's on, the password isn't enough — a code is emailed to the account's own address. */
async function needsEmailCode() {
  if (twoFaPassed()) return false;
  if (!twoFactorReady()) return false; // the loginCode backend isn't deployed: nothing to ask for
  let on = false;
  let answered = false;
  try { on = await twoFactorEnabled(); answered = true; } catch (err) { console.warn('Extra sign-in protection: check skipped', err); }
  // Only remember "no code needed" when the service really said so; a failed check is retried on the next page.
  if (!on) { if (answered) markTwoFaPassed(); return false; }
  return true;
}

async function askForEmailCode() {
  const { hint } = await sendTwoFactorCode('signin');
  $('tf-email-label').textContent = hint;
  $('tf-code').value = '';
  show('twofa');
  startCooldown($('tf-resend'));
  setAlert('We emailed you a sign-in code.', 'ok');
}

async function finishSignIn() {
  const user = await loadUser();
  if (!user) throw new Error('Signed in, but your account could not be loaded. Please try again.');
  if (await needsEmailCode()) { await askForEmailCode(); return; }
  if (user.role !== 'parishioner') {
    // Loaded here so the sign-in page doesn't carry the data client until it's needed.
    const [{ logActivity }] = await Promise.all([import('../shared/js/activity-log.js'), import('../shared/js/amplify-init.js')]);
    await logActivity('Sign In', `Signed in to the ${user.role} portal`, { targetType: 'Account', targetId: user.sub });
  }
  const destination = destinationFor(user);
  portalHandoff(destination); // "Opening Admin portal…" while it loads
  window.location.replace(destination);
}

/* ---------- view switching ---------- */
function show(view, { keepAlert = false } = {}) {
  views.forEach(v => v.classList.toggle('hidden', v.dataset.view !== view));
  document.querySelectorAll('.lg-tab').forEach(t => {
    const on = t.dataset.view === view;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
  });
  $('lg-tabs').classList.toggle('hidden', !['signin', 'signup'].includes(view));
  if (!keepAlert) setAlert('');
  const first = document.querySelector(`.lg-view[data-view="${view}"] input`);
  first?.focus();
}

function setAlert(message, kind = 'error') {
  alertEl.textContent = message;
  alertEl.className = `lg-alert ${kind === 'ok' ? 'is-ok' : 'is-error'}${message ? '' : ' hidden'}`;
}

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { e.preventDefault(); show(go.dataset.go); }
  const tab = e.target.closest('.lg-tab');
  if (tab) show(tab.dataset.view);
  const pw = e.target.closest('[data-toggle-pw]');
  if (pw) {
    const input = $(pw.dataset.togglePw);
    const reveal = input.type === 'password';
    input.type = reveal ? 'text' : 'password';
    pw.textContent = reveal ? 'Hide' : 'Show';
    pw.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
  }
});

async function busy(form, fn) {
  const btn = form.querySelector('.lg-btn[type="submit"]');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Please wait…';
  try { await fn(); } catch (err) {
    console.error(err);
    setAlert(friendlyAuthError(err));
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

/* ---------- password rules (live checklist) ---------- */
const RULES = {
  len: (p) => p.length >= 8,
  upper: (p) => /[A-Z]/.test(p),
  lower: (p) => /[a-z]/.test(p),
  num: (p) => /\d/.test(p),
  sym: (p) => /[^A-Za-z0-9]/.test(p),
};
const passwordOk = (p) => Object.values(RULES).every(fn => fn(p));
$('su-password').addEventListener('input', () => {
  const p = $('su-password').value;
  document.querySelectorAll('#su-rules li').forEach(li => li.classList.toggle('ok', RULES[li.dataset.rule](p)));
});
$('rp-password').addEventListener('input', () => {
  const p = $('rp-password').value;
  document.querySelectorAll('#rp-rules li').forEach(li => li.classList.toggle('ok', RULES[li.dataset.rule](p)));
});

/* ---------- reset-password two-step flow (code, then new password) ---------- */
function showResetView(email) {
  $('rp-email-label').textContent = email;
  $('rp-email-label2').textContent = email;
  $('rp-code').value = '';
  $('rp-password').value = '';
  $('rp-password2').value = '';
  document.querySelectorAll('#rp-rules li').forEach(li => li.classList.remove('ok'));
  $('rp-step-code').classList.remove('hidden');
  $('rp-step-password').classList.add('hidden');
  $('rp-step-password').querySelector('.lg-btn[type="submit"]').disabled = true;
  show('reset');
}

function rpContinue() {
  const code = $('rp-code').value.trim();
  if (!/^\d{6}$/.test(code)) { setAlert('Please enter the 6-digit code from the email.'); return; }
  setAlert('');
  $('rp-step-code').classList.add('hidden');
  $('rp-step-password').classList.remove('hidden');
  $('rp-step-password').querySelector('.lg-btn[type="submit"]').disabled = false;
  $('rp-password').focus();
}
$('rp-continue').addEventListener('click', rpContinue);
$('rp-code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); rpContinue(); }
});

/* ---------- forms ---------- */
const form = (view) => document.querySelector(`.lg-view[data-view="${view}"]`);

form('signin').addEventListener('submit', (e) => {
  e.preventDefault();
  const email = $('si-email').value.trim();
  const password = $('si-password').value;
  if (!email || !password) { setAlert('Please enter your email and password.'); return; }
  busy(e.target, async () => {
    const step = await signIn(email, password);
    if (step === 'DONE') return finishSignIn();
    if (step === 'CONFIRM_SIGN_UP') {
      pendingEmail = email; pendingPassword = password;
      $('cf-email-label').textContent = email;
      try { await resendCode(email); notifySignupCode(email); } catch { /* a code may already be on its way */ }
      show('confirm');
      setAlert('Please confirm your email first — we sent you a new code.', 'ok');
      return;
    }
    if (step === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') { show('newpass'); return; }
    if (step === 'RESET_PASSWORD') {
      pendingEmail = email;
      await startPasswordReset(email);
      notifyPasswordReset(email);
      showResetView(email);
      setAlert('Your password needs to be reset. We emailed you a code.', 'ok');
      return;
    }
    setAlert('This sign-in needs a step SacraDigit doesn’t support yet. Please contact the parish IT team.');
  });
});

$('su-consent-mount').innerHTML = consentBoxHtml('su-consent');
$('su-consent').addEventListener('change', () => $('su-consent-box').classList.remove('has-error'));

form('signup').addEventListener('submit', (e) => {
  e.preventDefault();
  const firstName = $('su-first').value.trim();
  const lastName = $('su-last').value.trim();
  const email = $('su-email').value.trim();
  const password = $('su-password').value;
  if (!firstName || !lastName || !email) { setAlert('Please fill in your name and email.'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setAlert('Please enter a valid email address.'); return; }
  if (!passwordOk(password)) { setAlert('Your password doesn’t meet all the rules below it yet.'); return; }
  if (password !== $('su-password2').value) { setAlert('The two passwords don’t match.'); return; }
  if (!$('su-consent').checked) {
    $('su-consent-box').classList.add('has-error');
    setAlert('Please read and agree to the Terms and Data Privacy Statement.');
    return;
  }
  busy(e.target, async () => {
    const step = await signUp({ email, password, firstName, lastName });
    queueConsent('sign-up'); // saved at first sign-in, when there's a session
    pendingEmail = email; pendingPassword = password;
    if (step === 'CONFIRM_SIGN_UP') {
      $('cf-email-label').textContent = email;
      notifySignupCode(email, firstName);
      show('confirm');
      setAlert('Account created. Enter the code we emailed you.', 'ok');
    } else {
      await signIn(email, password);
      await finishSignIn();
    }
  });
});

form('confirm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('cf-code').value.trim();
  if (!/^\d{6}$/.test(code)) { setAlert('Please enter the 6-digit code from the email.'); return; }
  busy(e.target, async () => {
    await confirmCode(pendingEmail, code);
    // The typed password is only kept in memory for this one automatic sign-in; don't hold on to it afterwards.
    const password = pendingPassword;
    pendingPassword = '';
    if (password) {
      const step = await signIn(pendingEmail, password);
      if (step === 'DONE') return finishSignIn();
    }
    show('signin');
    $('si-email').value = pendingEmail;
    setAlert('Your email is confirmed. Please sign in.', 'ok');
  });
});

$('cf-resend').addEventListener('click', async () => {
  try { await resendCode(pendingEmail); notifySignupCode(pendingEmail); setAlert('A new code is on its way.', 'ok'); startCooldown($('cf-resend')); }
  catch (err) { setAlert(friendlyAuthError(err)); }
});

$('rp-resend').addEventListener('click', async () => {
  try { await startPasswordReset(pendingEmail); notifyPasswordReset(pendingEmail); setAlert('A new code is on its way.', 'ok'); startCooldown($('rp-resend')); }
  catch (err) { setAlert(friendlyAuthError(err)); }
});

form('forgot').addEventListener('submit', (e) => {
  e.preventDefault();
  const email = $('fp-email').value.trim();
  if (!email) { setAlert('Please enter your email.'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setAlert('Please enter a valid email address.'); return; }
  busy(e.target, async () => {
    pendingEmail = email;
    try {
      await startPasswordReset(email);
      notifyPasswordReset(email);
    } catch (err) {
      // "No such account" must look the same as success, or this form tells strangers who has an account.
      // Real problems (too many tries, network) are still shown.
      if (!['UserNotFoundException', 'InvalidParameterException', 'NotAuthorizedException'].includes(err?.name)) throw err;
    }
    showResetView(email);
    setAlert('If that email has an account, a code is on its way.', 'ok');
  });
});

form('reset').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('rp-code').value.trim();
  const password = $('rp-password').value;
  const password2 = $('rp-password2').value;
  if (!/^\d{6}$/.test(code)) { setAlert('Please enter the 6-digit code from the email.'); return; }
  if (!passwordOk(password)) { setAlert('Password must be at least 8 characters with an uppercase letter, a lowercase letter, a number, and a symbol.'); return; }
  if (password !== password2) { setAlert('The two passwords don’t match.'); return; }
  busy(e.target, async () => {
    try {
      await finishPasswordReset(pendingEmail, code, password);
    } catch (err) {
      // The code is only checked on this last step, but its box is hidden by now:
      // send the person back to it instead of leaving them stuck on the password page.
      if (err?.name === 'CodeMismatchException' || err?.name === 'ExpiredCodeException') {
        $('rp-step-code').classList.remove('hidden');
        $('rp-step-password').classList.add('hidden');
        $('rp-code').value = '';
        $('rp-code').focus();
      }
      throw err;
    }
    show('signin');
    $('si-email').value = pendingEmail;
    setAlert('Password changed. You can sign in now.', 'ok');
  });
});

form('twofa').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = cleanCode($('tf-code').value);
  if (!code) { setAlert('Please enter the 6-digit code from your email.'); return; }
  busy(e.target, async () => {
    await checkTwoFactorCode('signin', code);
    markTwoFaPassed();
    await finishSignIn();
  });
});
$('tf-resend').addEventListener('click', async () => {
  try { await askForEmailCode(); setAlert('We sent you a new code.', 'ok'); } catch (err) { setAlert(err.message || friendlyAuthError(err)); }
});
$('tf-cancel').addEventListener('click', async () => { await signOut(); show('signin'); });
// Digits only. (This used to be /D/g, which stripped the letter "D" and let every other letter through.)
$('tf-code').addEventListener('input', () => { $('tf-code').value = $('tf-code').value.replace(/\D/g, ''); });
// Same for the sign-up and reset codes, so a pasted "123 456" still works.
['cf-code', 'rp-code'].forEach((id) => $(id).addEventListener('input', () => { $(id).value = $(id).value.replace(/\D/g, ''); }));

form('newpass').addEventListener('submit', (e) => {
  e.preventDefault();
  const password = $('np-password').value;
  if (!passwordOk(password)) { setAlert('Password must be at least 8 characters with an uppercase letter, a lowercase letter, a number, and a symbol.'); return; }
  busy(e.target, async () => {
    const step = await setNewPassword(password);
    if (step === 'DONE') return finishSignIn();
    setAlert('Please contact the parish IT team to finish setting up this account.');
  });
});

/* ---------- already signed in? skip the form ---------- */
(async () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('view') === 'signup') show('signup');
  // Signed out by idle-logout.js
  let reason = null;
  try { reason = sessionStorage.getItem('sdLogoutReason'); sessionStorage.removeItem('sdLogoutReason'); } catch { /* storage blocked */ }
  if (reason === 'idle') setAlert("You've been logged out for your security because there was no activity for a while. Please sign in again.", 'ok');
  if (await isSignedIn()) {
    try { await finishSignIn(); } catch { /* stay on the form */ }
  }
})();
