import { errorText } from './errors.mjs';
import { tokenCreateUrl, OLD_LINK } from './lib.mjs';
import { TOKEN_KEY, PROJECT_KEY, $, store, app, toast, resetSession, show, call, isPhone, oldLink, readLink } from './common.mjs';

$('login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  app.token = $('token').value.trim();
  $('token').value = ''; // review #813: a shared browser never finds the full token in the field after « Se déconnecter »
  store.set(TOKEN_KEY, app.token);
  $('login-error').textContent = '';
  // A project that fails to open says so, as on page load (issue #591).
  call('start').catch((err) => toast(errorText(err)));
});
$('logout').addEventListener('click', () => {
  resetSession({ forget: true });
  show('login');
});
// Issue #869: the token gone from the browser (« Se déconnecter » in another tab, the site's data cleared) signs this tab
// out too, with no message: its reads and timers stop and it keeps nothing of the session. A token another tab stored
// since (a new sign-in) is left alone, and the stored project names are forgotten only after a real sign-out: a token
// refused in another tab keeps them (resetSession without `forget`).
window.addEventListener('storage', (e) => {
  if (!app.token || (e.key !== null && (e.key !== TOKEN_KEY || e.newValue !== null))) return;
  resetSession({ forget: !store.get(TOKEN_KEY) && !store.get(PROJECT_KEY) });
  $('login-error').textContent = '';
  show('login');
});

// The login screen of a phone (issue #736): its own 90-day token, and a sentence saying so.
export function dressLogin() {
  $('token-create').href = tokenCreateUrl(isPhone());
  $('login-phone').hidden = !isPhone();
}
dressLogin();

// An old link (a token in the address, refused since issue #736): signed in, a toast; signed out, under the field.
function sayOldLink() {
  if (app.token) toast(OLD_LINK);
  else $('login-error').textContent = OLD_LINK;
}
export function tellOldLink() {
  if (oldLink) sayOldLink();
}
// A link opened in a tab where the panel is already open only changes the fragment: no reload, so the address is read
// and wiped again here, for the whole life of the page (whoever is signed in).
window.addEventListener('hashchange', () => {
  const kind = readLink();
  if (kind === 'phone') dressLogin();
  if (kind === 'old') sayOldLink();
});
