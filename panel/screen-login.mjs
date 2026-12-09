import { errorText } from './errors.mjs';
import { tokenCreateUrl, OLD_LINK } from './lib.mjs';
import { TOKEN_KEY, $, store, app, toast, resetSession, show, call, isPhone, oldLink } from './common.mjs';

$('login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  app.token = $('token').value.trim();
  store.set(TOKEN_KEY, app.token);
  $('login-error').textContent = '';
  // A project that fails to open says so, as on page load (issue #591).
  call('start').catch((err) => toast(errorText(err)));
});
$('logout').addEventListener('click', () => {
  resetSession({ forget: true });
  show('login');
});

// The login screen of a phone (issue #736): its own 90-day token, and a sentence saying so.
export function dressLogin() {
  $('token-create').href = tokenCreateUrl(isPhone());
  $('login-phone').hidden = !isPhone();
}
dressLogin();

// An old link (a token in the address, refused since issue #736): signed in, a toast; signed out, under the field.
export function tellOldLink() {
  if (!oldLink) return;
  if (app.token) toast(OLD_LINK);
  else $('login-error').textContent = OLD_LINK;
}
