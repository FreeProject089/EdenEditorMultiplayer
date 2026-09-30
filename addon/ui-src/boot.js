/* Glue: build the bridge from the real browser globals, then app.js runs.
 * `typeof A3API` is used because inside the game A3API is injected only into a
 * page served from a whitelisted path, and referencing it bare would throw
 * anywhere else. */
window.renderMarkdown = renderMarkdown;
window.EEMP = createBridge({
  A3API: typeof A3API !== 'undefined' ? A3API : null,
  setTimeout: function (f, ms) { return window.setTimeout(f, ms); },
  clearTimeout: function (id) { return window.clearTimeout(id); },
  atob: function (s) { return window.atob(s); },
  TextDecoder: window.TextDecoder,
  mock: eemMock
});
