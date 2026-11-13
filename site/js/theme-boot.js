/* Applied BEFORE the first render, so there is no flash of the wrong theme or language.
   Loaded from <head> as an external file (the CSP forbids inline scripts).
   Theme: the stored choice, else the system setting. Language: English unless the visitor explicitly chose French
   (key eem-site-lang2, written only by a click on the EN / FR buttons; the browser language is never used). */
(function () {
  var t = null, l = null, r = document.documentElement;
  try { t = localStorage.getItem('eem-site-theme'); l = localStorage.getItem('eem-site-lang2'); } catch (e) { /* storage blocked */ }
  if (t !== 'dark' && t !== 'light') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  r.dataset.theme = t;
  if (l === 'fr') r.lang = 'fr';
})();
