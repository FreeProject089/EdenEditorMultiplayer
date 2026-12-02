// Applies the saved light/dark choice before the first paint (an external file:
// the CSP is default-src 'self', so it cannot be inline). No choice saved = follow
// the system (color-scheme: light dark in the CSS). launcher.js owns the toggle.
(function () {
  try {
    var t = localStorage.getItem('eem.theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (_) { /* storage blocked: follow the system */ }
})();
