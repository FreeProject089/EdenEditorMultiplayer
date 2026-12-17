/* Runs from <head> before the first render (an external file: the CSP forbids inline scripts).
   Theme: the stored choice, else the system setting. Language: a page published in both languages carries data-twin on
   <html>; when the visitor chose the other language with the EN / FR switch (key eem-site-lang2), go to the twin now.
   A page that exists in one file only switches in place. The browser language is never read. */
(function () {
  var r = document.documentElement, t = null, l = null;
  try { t = localStorage.getItem('eem-site-theme'); l = localStorage.getItem('eem-site-lang2'); } catch (e) { /* storage blocked */ }
  if (t !== 'dark' && t !== 'light') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  r.setAttribute('data-theme', t);
  var twin = r.getAttribute('data-twin');
  if (twin) {
    if ((l === 'fr' || l === 'en') && l !== r.lang) location.replace(twin + location.hash);
  } else if (l === 'fr') r.lang = 'fr';
})();
