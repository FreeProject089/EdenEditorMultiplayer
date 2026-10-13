/* Preview backend, used ONLY when there is no A3API (the page opened in an
 * ordinary browser to look at it, or run by the node tests). Inside the game
 * A3API exists, bridge.mode is 'a3' and this function is never called.
 *
 * Preview switches, in the URL hash after the view name:
 *   #sessions!offline    server down            #git!nosession   connected, no session
 *   #people!empty        no list has anything   #content!none    nothing missing
 *   #git!fail            every K5 action fails with a message
 *   #snapshots!diff  #git!merge  #git!dlg  #you!toast   open a result / dialog / toasts
 *   #status!fr           French */
var mockPrefs = { showPeers: true, toasts: true };
function eemMock(name, args) {
  var now = Date.now();
  var ver = (typeof window !== 'undefined' && window.EEM_DATA && window.EEM_DATA.versions && window.EEM_DATA.versions.addon) || '0.3.0';
  var hash = (typeof location !== 'undefined' && location.hash) || '';
  var empty = hash.indexOf('!empty') >= 0;
  var myRole = hash.indexOf('!viewer') >= 0 ? 'viewer' : 'host';
  var me = { clientId: 'cli_me', name: 'Preview', color: '#ffb000', role: myRole, branch: 'main' };
  var peers = [me,
    { clientId: 'cli_b', name: 'Bravo', color: '#4aa3e0', role: 'editor', branch: 'feature-roads' },
    { clientId: 'cli_c', name: 'Charlie', color: '#e06a4a', role: 'viewer', branch: 'main' }];
  var presence = [
    { clientId: 'cli_me', name: 'Preview', color: '#ffb000', role: myRole, selection: ['ent_91cd'], editing: '', camera: [[1200, 900, 40], [0, 1, -0.2]] },
    { clientId: 'cli_b', name: 'Bravo', color: '#4aa3e0', role: 'editor', branch: 'feature-roads', selection: ['ent_44ab', 'ent_44ac', 'ent_44ad'], editing: 'ent_44ab', camera: [[3400, 5200, 60], [1, 0, -0.3]] },
    { clientId: 'cli_c', name: 'Charlie', color: '#e06a4a', role: 'viewer', selection: [], editing: '', camera: [[900, 300, 90], [0, -1, -0.5]] }];
  var fail = hash.indexOf('!fail') >= 0;
  var K5 = ['lobby.create', 'lobby.join', 'lobby.leave', 'branch.create', 'branch.switch', 'branch.merge', 'branch.delete',
    'snapshot.save', 'snapshot.list', 'snapshot.diff', 'snapshot.restore', 'save.sqm', 'save.backup', 'save.list', 'save.restore', 'identity.set', 'camera.goto', 'console.open', 'prefs.set', 'entity.focus'];
  if (fail && K5.indexOf(name) >= 0) return { ok: false, error: 'not-implemented', message: 'Preview: this action is refused on purpose (#fail).' };
  switch (name) {
    case 'info':
      if (hash.indexOf('!offline') >= 0) return { addon: ver, arma: '2.22 (preview)', profile: 'Preview', displayName: 'Preview', connected: false, listening: false, clientId: '', sessionId: '', url: '127.0.0.1:8090', revision: 0, branch: 'main', lang: 'en', color: '#ffb000ff', world: 'Altis', peers: [] };
      if (hash.indexOf('!nosession') >= 0) return { addon: ver, arma: '2.22 (preview)', profile: 'Preview', displayName: 'Preview', connected: true, listening: true, clientId: 'cli_me', sessionId: '', url: '127.0.0.1:8090', revision: 0, branch: 'main', lang: 'en', color: '#ffb000ff', world: 'Altis', peers: [] };
      return { addon: ver, arma: '2.22 (preview)', profile: 'Preview', displayName: 'Preview', connected: true, listening: false, clientId: 'cli_me',
        sessionId: 'sess_preview', url: '127.0.0.1:8090', revision: 128, branch: 'main', lang: hash.indexOf('!fr') >= 0 ? 'fr' : 'en', color: '#ffb000ff', world: 'Altis', joinCode: 'K7Q2-MX', peers: empty ? [] : presence };
    case 'query':
      switch (args[0]) {
        case 'status': return { serverVersion: ver, protocol: 1, sessionId: 'sess_preview', revision: 128, clients: empty ? [me] : peers };
        case 'sessions': return { v: 1, server: ver, lobbies: empty ? [] : [
          { sessionId: 'sess_a', title: 'Operation Night Owl', topic: '', hostName: 'Alpha', players: 3, maxPlayers: 8, hasPassword: false, revision: 412, world: 'Altis', visibility: 'public', requiredMods: [{ mod: '@RHSUSAF', classes: 12 }, { mod: '@CUP_Terrains', classes: 3 }, { mod: '@ACE', classes: 40 }] },
          { sessionId: 'sess_b', title: 'Range rebuild', topic: '', hostName: 'Delta', players: 1, maxPlayers: 4, hasPassword: true, revision: 12, world: 'Altis', visibility: 'public', requiredMods: [] },
          { sessionId: 'sess_c', title: 'Coastal assault', topic: '', hostName: 'Echo', players: 2, maxPlayers: 6, hasPassword: false, revision: 77, world: 'Stratis', visibility: 'public', requiredMods: [{ mod: '@RHSUSAF', classes: 5 }] }] };
        case 'git': return { sessionId: 'sess_preview', revision: 128,
          branches: [{ name: 'main', base: 0, head: 128, commits: 128, by: 'Preview' }, { name: 'feature-roads', base: 90, head: 111, commits: 21, by: 'Bravo' }, { name: 'night-pass', base: 100, head: 104, commits: 4, by: 'Charlie' }],
          snapshots: empty ? [] : [{ revision: 60, label: 'before-roads', digest: 'a1b2c3d4e5f6', createdAt: now - 3600000, by: 'Bravo' }, { revision: 120, label: 'Preview 902', digest: '0f9e8d7c6b5a', createdAt: now - 120000, by: 'Preview' }],
          byBranch: { main: ['Preview', 'Charlie'], 'feature-roads': ['Bravo'] }, players: peers };
        case 'activity': return { sessionId: 'sess_preview', revision: 128, total: 128, presence: [],
          entries: empty ? [] : [{ revision: 128, author: 'Bravo', text: 'moved ent_44ab', at: now - 20000, branch: 'main', type: 'entity.transform', entityId: 'ent_44ab' },
            { revision: 127, author: 'Preview', text: 'created B_Soldier_F', at: now - 90000, branch: 'main', type: 'entity.create', entityId: 'ent_91cd' },
            { revision: 126, author: 'Charlie', text: 'edited attribute skill on ent_7710', at: now - 400000, branch: 'feature-roads', conflict: 1, type: 'entity.attribute', entityId: 'ent_7710' }],
          authors: [{ name: 'Preview', ops: 71 }, { name: 'Bravo', ops: 40 }, { name: 'Charlie', ops: 17 }] };
        case 'history': {
          var hp = args[1] || {};
          var hrow = function (rev, author, color, type, kind, ent, text, ago) { return { revision: rev, author: author, color: color, clientId: 'cli_' + author.toLowerCase(), type: type, kind: kind, entityId: ent, text: text, at: now - ago, branch: 'main' }; };
          var hrows = empty ? [] : [hrow(128, 'Bravo', '#4aa3e0', 'entity.transform', 'move', 'ent_44ab', 'moved ent_44ab to 1204.5 880 0', 20000),
            hrow(127, 'Preview', '#ffb000', 'entity.create', 'create', 'ent_91cd', 'created B_Soldier_F ent_91cd at 1210 884 0', 90000),
            hrow(126, 'Charlie', '#e06a4a', 'entity.attribute', 'edit', 'ent_7710', 'set skill on ent_7710 to 0.8', 400000),
            hrow(125, 'Bravo', '#4aa3e0', 'entity.transform', 'move', 'ent_44ab', 'moved ent_44ab to 1190 870 0', 520000),
            hrow(124, 'Charlie', '#e06a4a', 'entity.delete', 'delete', 'ent_0012', 'deleted ent_0012', 900000),
            hrow(123, 'Bravo', '#4aa3e0', 'entity.create', 'create', 'ent_44ab', 'created Land_HBarrier_5_F ent_44ab at 1180 860 0', 1500000)];
          if (!empty) hrows[2].conflict = 1;
          var hent = null;
          if (hp.entityId) { var mine = hrows.filter(function (r) { return r.entityId === hp.entityId; }); hent = { entityId: hp.entityId, total: mine.length, changes: mine }; }
          return { sessionId: 'sess_preview', revision: 128, branches: ['main', 'feature-roads', 'night-pass'], branch: hp.branch || 'main', total: empty ? 0 : 128, window: hrows.length, entries: hrows, entity: hent,
            authors: empty ? [] : [{ clientId: 'cli_bravo', name: 'Bravo', color: '#4aa3e0', role: 'editor', count: 3, lastAt: now - 20000, kinds: { move: 2, create: 1 } }, { clientId: 'cli_charlie', name: 'Charlie', color: '#e06a4a', role: 'editor', count: 2, lastAt: now - 400000, kinds: { edit: 1, delete: 1 } }, { clientId: 'cli_preview', name: 'Preview', color: '#ffb000', role: 'host', count: 1, lastAt: now - 90000, kinds: { create: 1 } }] };
        }
        default: return {};
      }
    case 'selection': return { ok: true, data: { uuids: empty ? [] : ['ent_44ab'], selected: empty ? 0 : 1 } };
    case 'save.sqm': return { ok: true, data: { name: 'EEM_sess_preview_main', folder: 'Documents\\Arma 3 - Other Profiles\\Preview\\missions' } };
    case 'save.backup': return { ok: true, data: { count: 2 } };
    case 'save.restore': return { ok: true, data: { created: 12, skipped: 1, host: true } };
    case 'save.list': return { ok: true, data: { name: 'EEM_sess_preview_main', folder: 'Documents\\Arma 3 - Other Profiles\\Preview\\missions', backups: empty ? [] : [
      { id: 'b2_128', session: 'sess_preview', branch: 'main', revision: 128, at: '2026-10-06 21:40', world: 'Altis', count: 42, total: 42 },
      { id: 'b1_100', session: 'sess_preview', branch: 'main', revision: 100, at: '2026-10-06 21:38', world: 'Altis', count: 1500, total: 1800 }] } };
    case 'lobby.create': return { ok: true, data: { sessionId: 'sess_new', code: 'K7Q2-MX' } };
    case 'lobby.join': case 'lobby.leave': case 'branch.create': case 'branch.switch': case 'branch.delete':
    case 'snapshot.save': case 'snapshot.list': case 'snapshot.restore': case 'identity.set': case 'console.open':
      return { ok: true, data: {} };
    case 'server.set': { var su = String(((args && args[0]) || {}).url || ''); return { ok: true, data: { url: su || 'ws://127.0.0.1:8090', custom: su !== '' } }; }
    case 'prefs.set': { var pa = (args && args[0]) || {}; mockPrefs = { showPeers: typeof pa.showPeers === 'boolean' ? pa.showPeers : mockPrefs.showPeers, toasts: typeof pa.toasts === 'boolean' ? pa.toasts : mockPrefs.toasts }; return { ok: true, data: { showPeers: mockPrefs.showPeers, toasts: mockPrefs.toasts } }; }
    case 'entity.focus': return { ok: true, data: { entityId: args && args[0] && args[0].entityId } };
    case 'camera.goto': return { ok: true, data: { clientId: args && args[0] && args[0].clientId } };
    case 'branch.merge': {
      var a = (args && args[0]) || {};
      if (a.strategy === 'fail') return { ok: false, error: 'merge-conflict', message: 'Merge refused: 2 conflicts, nothing was written.', data: { strategy: 'fail', merged: 0, conflicts: [{ entityId: 'ent_7710', text: 'attribute skill' }, { entityId: 'ent_44ab', text: 'position' }] } };
      return { ok: true, data: { strategy: a.strategy, merged: 21, conflicts: [] } };
    }
    case 'snapshot.diff': return { ok: true, data: { rev: 60, head: 128, changes: [
      { type: 'entity.create', entityId: 'ent_91cd', class: 'B_Soldier_F', author: 'Preview' },
      { type: 'entity.transform', entityId: 'ent_44ab', class: 'Land_HBarrier_5_F', author: 'Bravo', text: 'moved 42 m' },
      { type: 'entity.transform', entityId: 'ent_44ac', class: 'Land_HBarrier_5_F', author: 'Bravo', text: 'moved 42 m' },
      { type: 'entity.attribute', entityId: 'ent_7710', class: 'B_Soldier_F', author: 'Charlie', text: 'skill' },
      { type: 'entity.delete', entityId: 'ent_0012', class: 'Land_Cargo20_F', author: 'Charlie' }] } };
    case 'content.missing':
      if (hash.indexOf('!none') >= 0 || empty) return { ok: true, data: { total: 0, groups: [] } };
      return { ok: true, data: { total: 15, groups: [
        { mod: '@RHSUSAF', count: 12, classes: ['rhs_weap_m4a1', 'rhsusf_army_ocp_rifleman', 'RHS_M2A2', 'rhsusf_m1025_w_m2', 'rhsusf_stryker_m1126_m2_d'] },
        { mod: '@CUP_Terrains', count: 2, classes: ['CUP_B_nM_Pier', 'CUP_bunker_small'] },
        { mod: '', count: 1, classes: ['Old_Mod_Crate'] }] } };
    default: return { ok: true };
  }
}
