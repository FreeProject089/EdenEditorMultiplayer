// Mermaid diagrams on the EEM docs. A ```mermaid block is published as <pre class="diagram"> (mkdocs.yml,
// superfences). This file loads the copy of Mermaid kept next to it (vendor/, MIT) only on pages that have one,
// draws each diagram in the page's colours, and draws them again when the reader switches light / dark.
// Same-origin only: the site's Content-Security-Policy allows no script from another host.
(function () {
  'use strict';
  var blocks = Array.prototype.slice.call(document.querySelectorAll('pre.diagram'));
  if (!blocks.length) return;
  var me = document.currentScript && document.currentScript.src;
  var vendor = me ? me.replace(/diagrams\.js(\?.*)?$/, 'vendor/mermaid.min.js') : 'javascripts/vendor/mermaid.min.js';
  var holders = blocks.map(function (pre) {
    var code = pre.querySelector('code');
    var div = document.createElement('div');
    div.className = 'eem-diagram';
    div.setAttribute('data-src', (code || pre).textContent);
    div.setAttribute('role', 'img');
    pre.parentNode.insertBefore(div, pre);
    div.appendChild(pre);
    return div;
  });
  var css = function (name) { return getComputedStyle(document.body).getPropertyValue(name).trim(); };
  var n = 0;
  function draw() {
    var dark = document.body.getAttribute('data-md-color-scheme') === 'slate';
    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'base',
      fontFamily: css('--md-text-font-family') || 'system-ui, sans-serif',
      themeVariables: {
        darkMode: dark,
        background: css('--eem-surface'),
        primaryColor: css('--eem-sunken'),
        primaryTextColor: css('--eem-ink'),
        primaryBorderColor: css('--eem-accent'),
        secondaryColor: css('--eem-select'),
        tertiaryColor: css('--eem-surface'),
        lineColor: css('--eem-ink-3'),
        textColor: css('--eem-ink'),
        noteBkgColor: css('--eem-select'),
        noteTextColor: css('--eem-ink'),
        noteBorderColor: css('--eem-rule-2'),
        actorBkg: css('--eem-sunken'),
        actorBorder: css('--eem-accent'),
        actorTextColor: css('--eem-ink'),
        signalColor: css('--eem-ink-2'),
        signalTextColor: css('--eem-ink'),
        labelBoxBkgColor: css('--eem-sunken'),
        labelTextColor: css('--eem-ink'),
        edgeLabelBackground: css('--eem-surface'),
        clusterBkg: css('--eem-bg'),
        clusterBorder: css('--eem-rule-2'),
        git0: css('--eem-accent'), git1: css('--eem-info'), git2: css('--eem-ok'), git3: css('--eem-warn')
      }
    });
    holders.forEach(function (div) {
      var id = 'eem-diagram-' + (n++);
      window.mermaid.render(id, div.getAttribute('data-src')).then(function (r) {
        div.innerHTML = r.svg;
      }, function (e) {
        // Leave the source readable when a diagram does not parse.
        if (window.console) console.info('diagram not drawn: ' + (e && e.message ? e.message : e));
      });
    });
  }
  var s = document.createElement('script');
  s.src = vendor;
  s.onload = function () {
    draw();
    new MutationObserver(draw).observe(document.body, { attributes: true, attributeFilter: ['data-md-color-scheme'] });
  };
  document.head.appendChild(s);
})();
