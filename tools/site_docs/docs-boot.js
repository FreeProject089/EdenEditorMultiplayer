/* Docs pages, from <head> after theme-boot.js (built into site/js/docs-boot.<hash>.js).
   A page that exists in both languages carries data-doc-lang and data-twin on <html>. When the visitor chose the
   other language with a click (key eem-site-lang2), go to the twin before the first render. The browser language
   is never read. Without a stored choice the page keeps its own language. */
(function () {
  var r = document.documentElement, twin = r.getAttribute('data-twin'), own = r.getAttribute('data-doc-lang'), l = null;
  try { l = localStorage.getItem('eem-site-lang2'); } catch (e) { /* storage blocked */ }
  if (twin && (l === 'fr' || l === 'en') && l !== own) { location.replace(twin + location.hash); return; }
  if (twin) r.lang = own;
})();
