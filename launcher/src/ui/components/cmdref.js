/* The grouped command reference of the launcher Console card, and the terminal examples.
 *
 * Data only, no DOM: launcher/src/ui/cmdline.js renders it, tools/cmdref.test.mjs checks that
 * every example parses with the shared parser (components/commands.js) so the reference can
 * never advertise a command the parser would refuse.
 *
 *   group.id    the title is the i18n key launcher.cmd.g.<id>
 *   item.id     the command id in commands.js (its description is shown)
 *   item.ex     the example that is put in the input when clicked
 *   item.game   only meaningful inside the game (shown with a badge)
 *
 * ES5, UMD, no dependency (same loaders as commands.js).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.EEM_CMDREF = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var GROUPS = [
    { id: 'session', items: [
      { id: 'sessions', ex: 'sessions' },
      { id: 'host', ex: 'host "Night op" --private' },
      { id: 'join', ex: 'join K7Q2MX' },
      { id: 'invite', ex: 'invite' },
      { id: 'who', ex: 'who' },
      { id: 'leave', ex: 'leave', game: true }
    ] },
    { id: 'branches', items: [
      { id: 'branch.list', ex: 'branch list' },
      { id: 'branch.new', ex: 'branch new roads from main' },
      { id: 'branch.switch', ex: 'branch switch roads' },
      { id: 'branch.merge', ex: 'branch merge roads into main' },
      { id: 'branch.delete', ex: 'branch delete roads' }
    ] },
    { id: 'versions', items: [
      { id: 'save', ex: 'save before the assault' },
      { id: 'versions', ex: 'versions' },
      { id: 'restore', ex: 'restore latest' },
      { id: 'undo', ex: 'undo', game: true },
      { id: 'redo', ex: 'redo', game: true }
    ] },
    { id: 'info', items: [
      { id: 'status', ex: 'status' },
      { id: 'help', ex: 'help' },
      { id: 'help', ex: 'help branch merge' },
      { id: 'clear', ex: 'clear' }
    ] }
  ];

  /* What to type in a terminal opened in the EEM folder: eem.bat on Windows. */
  var TERMINAL = [
    { line: 'eem.bat status' },
    { line: 'eem.bat sessions' },
    { line: 'eem.bat branch switch roads --yes' },
    { line: 'eem.bat', interactive: true }
  ];

  function examples() {
    var out = [];
    GROUPS.forEach(function (g) { g.items.forEach(function (it) { out.push(it.ex); }); });
    return out;
  }
  return { GROUPS: GROUPS, TERMINAL: TERMINAL, examples: examples };
});
