// Issue #736, ADR 0055: a link never carries a token. Loaded first, as a classic script, so a token in the address
// (an old link) leaves the address bar even if a module of the panel fails to load. It only wipes: the fragment becomes
// « #ancien-lien », which panel/lib.mjs (cleanLink) reads as an old link, so the panel still says it is refused.
// Same rules as cleanLink in panel/lib.mjs (test/phone-link.test.mjs checks both agree).
(function () {
  var TOKENISH = /jeton|lecture|token|github_pat|gh[pousr]_[A-Za-z0-9]{20}/i;
  var decoded = function (s) { try { return decodeURIComponent(s); } catch (e) { return s; } };
  var tokenish = function (s) { return TOKENISH.test(s) || TOKENISH.test(decoded(s)); };
  var hash = location.hash;
  var params = new URLSearchParams(location.search);
  var old = hash !== '#telephone' && tokenish(hash);
  Array.from(params).forEach(function (pair) {
    if (!/^(jeton|lecture|token|access_token)$/i.test(pair[0]) && !/github_pat|gh[pousr]_[A-Za-z0-9]{20}/i.test(pair[0] + pair[1])) return;
    params.delete(pair[0]);
    old = true;
  });
  if (!old) return;
  var left = params.toString();
  history.replaceState(null, '', location.pathname + (left ? '?' + left : '') + '#ancien-lien');
})();
