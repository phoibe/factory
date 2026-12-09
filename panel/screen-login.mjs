import { errorText } from './errors.mjs';
import { TOKEN_KEY, $, store, app, toast, resetSession, show, call, otherLink, takeOtherLink } from './common.mjs';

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

// A link with another token than the stored one (common.mjs, security pass #732): asked before the panel starts.
// Only « Utiliser le jeton du lien » changes account; « Garder mon jeton » and Échap keep the stored one.
export function askAboutLink() {
  if (!otherLink) return Promise.resolve();
  const d = $('link-token');
  return new Promise((done) => {
    d.addEventListener('close', () => { if (d.returnValue === 'take') takeOtherLink(); done(); }, { once: true });
    d.returnValue = '';
    d.showModal();
  });
}
