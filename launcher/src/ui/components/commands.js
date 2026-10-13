/* EEM command set: ONE parser and ONE vocabulary for the three ways to type a command.
 *
 *   in the game     the command line of the EEM panel      (addon/ui-src/app.js)
 *   in a browser    the "Commands" card of the launcher    (launcher/src/ui/cmdline.js)
 *   in a terminal   tools/eem.cjs / eem.bat
 *
 * What is shared, on purpose:
 *   * parse(line)        text -> {ok, cmd:{id, args, flags}} or {ok:false, error}
 *   * complete(line, c)  Tab completion and the suggestions list
 *   * helpLines(...)     the help text, English and French
 *   * runLauncher(...)   the executor for the two surfaces that speak HTTP (browser, terminal)
 *
 * What is NOT shared: the panel does not run runLauncher. It sits inside the game and
 * goes through the panel bridge to the SQF actions (EEM_fnc_panelCall), the same ones its
 * buttons use; see execCommand in addon/ui-src/app.js.
 *
 * Nothing here is a trust boundary. A command is an INTENTION: the server (or the SQF
 * side behind the bridge) decides, and every role and permission check is the one the
 * buttons already go through. This file never reads, prints or stores a token.
 *
 * One file, three loaders, no dependency:
 *   - Node:     const CMD = require('.../commands.js')
 *   - browser:  <script src="/components/commands.js">           -> window.EEM_CMD
 *   - panel:    inlined by tools/gen_panel.cjs inside a wrapper that supplies `module`
 * ES5 syntax on purpose: the panel runs in the game's embedded browser.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.EEM_CMD = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_LINE = 400;
  var MAX_TOKENS = 24;
  var NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
  var CODE_RE = /^[A-Za-z0-9_-]{3,64}$/;   // a join code, or (it has an underscore) a session id
  var URL_RE = /^((wss?|https?):\/\/)?[A-Za-z0-9._\[\]:-]{1,200}(\/[^\s]{0,100})?$/;
  var STRATEGIES = ['fail', 'ours', 'theirs'];

  /* ---- words the surfaces print (English and French) --------------------------------- */
  var MSG = {
    empty: { en: 'Type a command. "help" lists them.', fr: 'Tapez une commande. "help" les liste.' },
    unknown: { en: 'Unknown command "%1".', fr: 'Commande inconnue "%1".' },
    didYouMean: { en: 'Did you mean "%1"?', fr: 'Vouliez-vous dire "%1" ?' },
    usage: { en: 'Usage: %1', fr: 'Usage : %1' },
    quote: { en: 'A quote is not closed.', fr: 'Un guillemet n\'est pas fermé.' },
    chars: { en: 'Control characters are not allowed.', fr: 'Les caractères de contrôle sont interdits.' },
    tooLong: { en: 'That line is too long (at most %1 characters).', fr: 'Cette ligne est trop longue (%1 caractères au plus).' },
    tooMany: { en: 'Too many words (at most %1).', fr: 'Trop de mots (%1 au plus).' },
    badName: { en: '"%1" is not a valid branch name: 1 to 40 letters, digits, dot, dash or underscore, starting with a letter or digit.', fr: '"%1" n\'est pas un nom de branche valide : 1 à 40 lettres, chiffres, point, tiret ou souligné, en commençant par une lettre ou un chiffre.' },
    reserved: { en: '"main" is the original copy and cannot be used here.', fr: '"main" est la copie d\'origine et ne peut pas servir ici.' },
    badCode: { en: '"%1" is not a join code.', fr: '"%1" n\'est pas un code d\'invitation.' },
    badUrl: { en: '"%1" is not a server address.', fr: '"%1" n\'est pas une adresse de serveur.' },
    badNumber: { en: '--%1 needs a whole number from %2 to %3.', fr: '--%1 attend un nombre entier de %2 à %3.' },
    badStrategy: { en: '--strategy is fail, ours or theirs.', fr: '--strategy vaut fail, ours ou theirs.' },
    unknownOption: { en: 'Unknown option "%1" for this command.', fr: 'Option "%1" inconnue pour cette commande.' },
    missingValue: { en: 'Option --%1 needs a value.', fr: 'L\'option --%1 attend une valeur.' },
    unknownSub: { en: 'Unknown branch command "%1": list, new, switch, merge or delete.', fr: 'Commande de branche inconnue "%1" : list, new, switch, merge ou delete.' },
    extra: { en: 'Too many arguments: "%1".', fr: 'Trop d\'arguments : "%1".' },
    missing: { en: 'Missing <%1>.', fr: '<%1> manque.' },
    needsGame: { en: '"%1" acts on the running game. Type it in the EEM panel (Esc closes, the Commands button opens the command line), or use the button.', fr: '"%1" agit sur le jeu en cours. Tapez-la dans le panneau EEM (le bouton Commandes ouvre la ligne de commande), ou utilisez le bouton.' },
    needsSession: { en: 'You are not in a session. Use "host" or "join <code>" first.', fr: 'Vous n\'êtes dans aucune session. Utilisez d\'abord "host" ou "join <code>".' },
    needsToken: { en: 'This needs the admin token: start the launcher with EEM_ADMIN_TOKEN (or give the server\'s EEM_ADMIN_TOKEN to this command).', fr: 'Il faut le jeton admin : démarrez le lanceur avec EEM_ADMIN_TOKEN (ou donnez EEM_ADMIN_TOKEN du serveur à cette commande).' },
    needsYes: { en: '"%1" is destructive. Add --yes to confirm.', fr: '"%1" est destructive. Ajoutez --yes pour confirmer.' },
    noGame: { en: 'No Eden client is connected to the server.', fr: 'Aucun client Eden n\'est connecté au serveur.' },
    manyGames: { en: 'Several games are connected (%1). Say which with --client <id>.', fr: 'Plusieurs jeux sont connectés (%1). Précisez avec --client <id>.' },
    noVersion: { en: 'No saved version matches "%1". "versions" lists them.', fr: 'Aucune version enregistrée ne correspond à "%1". "versions" les liste.' },
    unreachable: { en: 'Cannot reach %1: %2', fr: '%1 est injoignable : %2' },
    refused: { en: 'Refused: %1', fr: 'Refusé : %1' },
    sent: { en: 'Order sent to the running Eden; it picks it up within 5 seconds.', fr: 'Ordre envoyé à l\'Eden en cours ; il le prend en compte sous 5 secondes.' }
  };
  function fmt(s, a) {
    for (var i = 0; a && i < a.length; i++) s = s.split('%' + (i + 1)).join(String(a[i]));
    return s;
  }
  function tr(lang, key) {
    var m = MSG[key];
    var s = m ? (m[lang] || m.en) : key;
    return fmt(s, Array.prototype.slice.call(arguments, 2));
  }

  /* ---- the command table ------------------------------------------------------------------
     id        what the executors switch on (also what the panel bridge names, where it has one)
     names     the words that select it; the first is the canonical spelling
     args      positional arguments; k = kind, req = required, rest = takes the remaining words,
               kw = an optional filler word allowed before it ("branch new x FROM y"), def = default
     flags     the options it accepts (besides the global --client --session --json)
     where     'game' = only meaningful inside the game; 'any' = any surface
     danger    asks for confirmation (a dialog in the panel, --yes in a terminal)                   */
  var C = [];
  function def(o) { C.push(o); }
  var EN = 'en', FR = 'fr';
  def({ id: 'help', names: [['help'], ['?'], ['h']], usage: 'help [command]', args: [{ n: 'topic', k: 'text', rest: true }], flags: [], where: 'any',
    desc: { en: 'List the commands, or explain one.', fr: 'Liste les commandes, ou en explique une.' },
    ex: ['help', 'help branch merge'] });
  def({ id: 'clear', names: [['clear'], ['cls']], usage: 'clear', args: [], flags: [], where: 'any',
    desc: { en: 'Clear the screen of this command line.', fr: 'Efface l\'écran de cette ligne de commande.' }, ex: [] });
  def({ id: 'status', names: [['status'], ['st']], usage: 'status', args: [], flags: [], where: 'any',
    desc: { en: 'Where things stand: server, game, session, branch.', fr: 'Où en sont les choses : serveur, jeu, session, branche.' }, ex: ['status'] });
  def({ id: 'connect', names: [['connect']], usage: 'connect [server-address]', args: [{ n: 'url', k: 'url' }], flags: [], where: 'game',
    desc: { en: 'Connect the game to the EEM server (optionally to this address).', fr: 'Connecte le jeu au serveur EEM (éventuellement à cette adresse).' }, ex: ['connect', 'connect 192.168.1.20:8090'] });
  def({ id: 'disconnect', names: [['disconnect']], usage: 'disconnect', args: [], flags: ['yes'], where: 'game', danger: true,
    desc: { en: 'Drop the connection to the server.', fr: 'Coupe la connexion au serveur.' }, ex: ['disconnect'] });
  def({ id: 'host', names: [['host']], usage: 'host [title] [--private] [--max N] [--password P] [--world W]', args: [{ n: 'title', k: 'text', rest: true, max: 48 }], flags: ['private', 'public', 'max', 'password', 'world'], where: 'any',
    desc: { en: 'Start a session from the Eden that is open and give you the join code.', fr: 'Démarre une session depuis l\'Eden ouvert et vous donne le code d\'invitation.' }, ex: ['host "Night operation" --private --max 6'] });
  def({ id: 'join', names: [['join']], usage: 'join <code|session-id> [--password P]', args: [{ n: 'code', k: 'code', req: true }], flags: ['password'], where: 'any',
    desc: { en: 'Join a session with its code (or its id, as "sessions" lists it).', fr: 'Rejoint une session avec son code (ou son id, comme "sessions" le liste).' }, ex: ['join K7Q2MX', 'join sess_night'] });
  def({ id: 'leave', names: [['leave']], usage: 'leave', args: [], flags: ['yes'], where: 'game', danger: true,
    desc: { en: 'Leave the session you are in.', fr: 'Quitte la session où vous êtes.' }, ex: ['leave'] });
  def({ id: 'sessions', names: [['sessions'], ['ls']], usage: 'sessions', args: [], flags: [], where: 'any',
    desc: { en: 'List the sessions you can join.', fr: 'Liste les sessions que vous pouvez rejoindre.' }, ex: ['sessions'] });
  def({ id: 'who', names: [['who'], ['people'], ['members']], usage: 'who', args: [], flags: [], where: 'any',
    desc: { en: 'Who is in the session, and which copy (branch) each person works on.', fr: 'Qui est dans la session, et sur quelle copie (branche) chacun travaille.' }, ex: ['who'] });
  def({ id: 'invite', names: [['invite']], usage: 'invite', args: [], flags: [], where: 'any',
    desc: { en: 'Show the join code to give to a friend.', fr: 'Affiche le code d\'invitation à donner à un ami.' }, ex: ['invite'] });
  def({ id: 'branch.list', names: [['branch', 'list'], ['branch', 'ls'], ['branches'], ['branch']], usage: 'branch list', args: [], flags: [], where: 'any',
    desc: { en: 'List the copies (branches) and who is working on each.', fr: 'Liste les copies (branches) et qui travaille sur chacune.' }, ex: ['branch list'] });
  def({ id: 'branch.new', names: [['branch', 'new'], ['branch', 'create'], ['branch', 'add']], usage: 'branch new <name> [from <branch>]',
    args: [{ n: 'name', k: 'branch', req: true, notMain: true }, { n: 'from', k: 'branch', kw: 'from', def: '@current' }], flags: [], where: 'any',
    desc: { en: 'Make a new copy, starting identical to the one you pick (default: the one you are on). It does not move you.', fr: 'Crée une nouvelle copie, identique à celle que vous choisissez (par défaut : celle où vous êtes). Elle ne vous déplace pas.' }, ex: ['branch new roads', 'branch new roads from main'] });
  def({ id: 'branch.switch', names: [['branch', 'switch'], ['branch', 'sw'], ['branch', 'checkout'], ['branch', 'use'], ['switch']], usage: 'branch switch <name>',
    args: [{ n: 'name', k: 'branch', req: true }], flags: ['yes'], where: 'any', danger: true,
    desc: { en: 'Work on that copy. Only YOU move; your mission is rebuilt from it.', fr: 'Travaillez sur cette copie. Seul VOUS bougez ; votre mission est reconstruite depuis elle.' }, ex: ['branch switch roads'] });
  def({ id: 'branch.merge', names: [['branch', 'merge'], ['merge']], usage: 'branch merge [<from>] [into <branch>] [--strategy fail|ours|theirs]',
    args: [{ n: 'from', k: 'branch', def: '@current' }, { n: 'into', k: 'branch', kw: 'into', def: 'main' }], flags: ['strategy'], where: 'any',
    desc: { en: 'Bring the changes of one copy into another (default: yours into main). If the same object changed on both: fail stops, ours keeps the target\'s, theirs takes the source\'s.', fr: 'Reporte les changements d\'une copie dans une autre (par défaut : la vôtre dans main). Si un même objet a changé des deux côtés : fail s\'arrête, ours garde celui de la cible, theirs prend celui de la source.' },
    ex: ['branch merge roads into main', 'branch merge roads --strategy theirs'] });
  def({ id: 'branch.delete', names: [['branch', 'delete'], ['branch', 'del'], ['branch', 'rm'], ['branch', 'remove']], usage: 'branch delete <name>',
    args: [{ n: 'name', k: 'branch', req: true, notMain: true }], flags: ['yes'], where: 'any', danger: true,
    desc: { en: 'Delete a copy nobody needs any more. Whoever is on it goes back to main.', fr: 'Supprime une copie dont personne n\'a plus besoin. Ceux qui y sont retournent sur main.' }, ex: ['branch delete roads'] });
  def({ id: 'save', names: [['save'], ['snapshot'], ['commit']], usage: 'save [label]', args: [{ n: 'label', k: 'text', rest: true, max: 80 }], flags: [], where: 'any',
    desc: { en: 'Save a version of the mission you can come back to.', fr: 'Enregistre une version de la mission à laquelle revenir.' }, ex: ['save before the assault'] });
  def({ id: 'versions', names: [['versions'], ['snapshots'], ['log']], usage: 'versions', args: [], flags: [], where: 'any',
    desc: { en: 'List the saved versions.', fr: 'Liste les versions enregistrées.' }, ex: ['versions'] });
  def({ id: 'restore', names: [['restore']], usage: 'restore <revision|label|latest>', args: [{ n: 'ref', k: 'rev', req: true, rest: true }], flags: ['yes'], where: 'any', danger: true,
    desc: { en: 'Go back to a saved version of the copy you are on. What you changed since is replaced.', fr: 'Revient à une version enregistrée de la copie où vous êtes. Ce que vous avez changé depuis est remplacé.' }, ex: ['restore latest', 'restore 120', 'restore before the assault'] });
  def({ id: 'undo', names: [['undo']], usage: 'undo', args: [], flags: [], where: 'game',
    desc: { en: 'Undo your last change.', fr: 'Annule votre dernier changement.' }, ex: ['undo'] });
  def({ id: 'redo', names: [['redo']], usage: 'redo', args: [], flags: [], where: 'game',
    desc: { en: 'Redo what you undid.', fr: 'Rétablit ce que vous avez annulé.' }, ex: ['redo'] });

  var FLAG_DEF = {
    yes: { short: 'y', bool: true },
    private: { bool: true }, public: { bool: true }, json: { bool: true },
    strategy: {}, max: {}, password: {}, world: {}, client: {}, session: {}
  };
  var GLOBAL_FLAGS = ['client', 'session', 'json'];

  function byId(id) { for (var i = 0; i < C.length; i++) if (C[i].id === id) return C[i]; return null; }

  /* ---- tokenizer ----------------------------------------------------------------------------- */
  /** Split a line into words. "double" or 'single' quotes keep spaces; inside double quotes a
      backslash escapes a quote or a backslash. Returns {tokens} or {error}. */
  function tokenize(line) {
    var s = String(line == null ? '' : line);
    if (s.length > MAX_LINE) return { error: 'tooLong', args: [MAX_LINE] };
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)) return { error: 'chars' };
    var out = [];
    var cur = '';
    var has = false;
    var q = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (q) {
        if (ch === '\\' && q === '"' && (s.charAt(i + 1) === '"' || s.charAt(i + 1) === '\\')) { cur += s.charAt(i + 1); i += 1; }
        else if (ch === q) q = '';
        else cur += ch;
      } else if (ch === '"' || ch === '\'') { q = ch; has = true; }
      else if (/\s/.test(ch)) { if (has || cur) { out.push(cur); cur = ''; has = false; } }
      else cur += ch;
    }
    if (q) return { error: 'quote' };
    if (has || cur) out.push(cur);
    if (out.length > MAX_TOKENS) return { error: 'tooMany', args: [MAX_TOKENS] };
    return { tokens: out };
  }

  /* ---- edit distance, for "did you mean" ------------------------------------------------------ */
  function lev(a, b) {
    var m = a.length, n = b.length, i, j;
    var d = [];
    for (i = 0; i <= m; i++) { d[i] = [i]; }
    for (j = 1; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
    return d[m][n];
  }
  function firstWords() {
    var seen = {}, out = [];
    C.forEach(function (c) { c.names.forEach(function (n) { if (!seen[n[0]]) { seen[n[0]] = 1; out.push(n[0]); } }); });
    return out;
  }
  function suggest(word) {
    var w = String(word || '').toLowerCase();
    var best = '', bd = 3;
    firstWords().forEach(function (n) { var d = lev(w, n); if (d < bd) { bd = d; best = n; } });
    return best;
  }

  /* ---- parse ------------------------------------------------------------------------------------- */
  function fail(code, args, extra) {
    var e = { code: code, args: args || [] };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return { ok: false, error: e };
  }
  /** Which command do these words select? Longest names first. */
  function select(words) {
    var best = null, bl = 0;
    C.forEach(function (c) {
      c.names.forEach(function (n) {
        if (n.length > words.length || n.length < bl) return;
        for (var i = 0; i < n.length; i++) if (words[i].toLowerCase() !== n[i]) return;
        if (n.length > bl) { best = c; bl = n.length; }
      });
    });
    return best ? { cmd: best, used: bl } : null;
  }
  function intIn(v, lo, hi) { return /^\d{1,6}$/.test(String(v)) && Number(v) >= lo && Number(v) <= hi; }

  function parse(line) {
    var tk = tokenize(line);
    if (tk.error) return fail(tk.error, tk.args);
    var toks = tk.tokens;
    if (!toks.length) return fail('empty');
    // options out, words in: "--strategy=ours", "--strategy ours", "-y"
    var words = [];
    var flags = {};
    var i;
    var raw = [];
    for (i = 0; i < toks.length; i++) raw.push(toks[i]);
    var pendFlag = [];
    for (i = 0; i < raw.length; i++) {
      var t = raw[i];
      var m = /^--([A-Za-z][A-Za-z-]*)(?:=(.*))?$/.exec(t);
      var sm = /^-([A-Za-z])$/.exec(t);
      if (m) { pendFlag.push([m[1].toLowerCase(), m[2], i]); }
      else if (sm) {
        var found = null;
        for (var k in FLAG_DEF) if (Object.prototype.hasOwnProperty.call(FLAG_DEF, k) && FLAG_DEF[k].short === sm[1].toLowerCase()) found = k;
        pendFlag.push([found || ('-' + sm[1]), undefined, i]);
      } else words.push({ t: t, i: i });
    }
    var pend = pendFlag;
    // A value-taking flag followed by a word takes it: "--max 8". Rebuild words without those.
    var taken = {};
    for (i = 0; i < pend.length; i++) {
      var name = pend[i][0], val = pend[i][1], at = pend[i][2];
      var d = Object.prototype.hasOwnProperty.call(FLAG_DEF, name) ? FLAG_DEF[name] : null;
      if (!d) return fail('unknownOption', [name.charAt(0) === '-' ? name : '--' + name]);
      if (d.bool) {
        if (val !== undefined) return fail('unknownOption', ['--' + name + '=' + val]);
        flags[name] = true;
      } else {
        if (val === undefined) {
          var nxt = raw[at + 1];
          if (nxt === undefined || /^-/.test(nxt)) return fail('missingValue', [name]);
          val = nxt; taken[at + 1] = true;
        }
        flags[name] = val;
      }
    }
    var pos = [];
    for (i = 0; i < words.length; i++) if (!taken[words[i].i]) pos.push(words[i].t);
    if (!pos.length) return fail('empty');

    var sel = select(pos);
    if (!sel) {
      var near = suggest(pos[0]);
      return fail('unknown', [pos[0]], near ? { suggestion: near } : null);
    }
    var c = sel.cmd;
    var rest = pos.slice(sel.used);
    if (c.id === 'branch.list' && rest.length) return fail('unknownSub', [rest[0]], { id: c.id, usage: 'branch list|new|switch|merge|delete' });

    // options this command accepts
    var allowed = c.flags.concat(GLOBAL_FLAGS);
    for (var fk in flags) if (Object.prototype.hasOwnProperty.call(flags, fk) && allowed.indexOf(fk) < 0) return fail('unknownOption', ['--' + fk], { id: c.id, usage: c.usage });

    // positional arguments
    var args = {};
    var ri = 0;
    for (i = 0; i < c.args.length; i++) {
      var a = c.args[i];
      if (a.kw && rest[ri] !== undefined && rest[ri].toLowerCase() === a.kw && rest[ri + 1] !== undefined) ri += 1;
      var v;
      if (a.rest) { v = rest.slice(ri).join(' '); ri = rest.length; if (v === '') v = undefined; }
      else { v = rest[ri]; if (v !== undefined) ri += 1; }
      if (v === undefined) {
        if (a.req) return fail('missing', [a.n], { id: c.id, usage: c.usage });
        if (a.def !== undefined) args[a.n] = a.def;
        continue;
      }
      var bad = checkArg(a, v);
      if (bad) { bad.error.id = c.id; bad.error.usage = c.usage; return bad; }
      args[a.n] = a.k === 'code' ? (v.indexOf('_') >= 0 ? v : v.toUpperCase()) : (a.k === 'rev' ? revOf(v) : v);
    }
    if (ri < rest.length) return fail('extra', [rest.slice(ri).join(' ')], { id: c.id, usage: c.usage });

    // option values
    if (flags.max !== undefined && !intIn(flags.max, 2, 64)) return fail('badNumber', ['max', 2, 64], { id: c.id, usage: c.usage });
    if (flags.strategy !== undefined && STRATEGIES.indexOf(String(flags.strategy).toLowerCase()) < 0) return fail('badStrategy', [], { id: c.id, usage: c.usage });
    if (flags.strategy !== undefined) flags.strategy = String(flags.strategy).toLowerCase();
    if (flags.max !== undefined) flags.max = Number(flags.max);
    if (flags.private && flags.public) return fail('extra', ['--private --public'], { id: c.id, usage: c.usage });
    if (flags.world !== undefined && !/^[A-Za-z0-9_]{1,40}$/.test(flags.world)) return fail('badName', [flags.world], { id: c.id, usage: c.usage });
    if (flags.password !== undefined && String(flags.password).length > 128) return fail('tooLong', [128], { id: c.id, usage: c.usage });
    if (flags.client !== undefined && !/^[A-Za-z0-9_.:-]{1,64}$/.test(flags.client)) return fail('badName', [flags.client], { id: c.id, usage: c.usage });
    if (flags.session !== undefined && !/^[A-Za-z0-9_.:-]{1,64}$/.test(flags.session)) return fail('badName', [flags.session], { id: c.id, usage: c.usage });
    if (c.id === 'branch.merge' && args.from && args.into && args.from === args.into && args.from !== '@current') return fail('extra', [args.from + ' into ' + args.into], { id: c.id, usage: c.usage });
    return { ok: true, cmd: { id: c.id, args: args, flags: flags, line: String(line).trim() } };
  }
  function revOf(v) {
    var s = String(v);
    if (/^\d{1,9}$/.test(s)) return { rev: Number(s) };
    if (s.toLowerCase() === 'latest') return { latest: true };
    return { label: s.slice(0, 80) };
  }
  function checkArg(a, v) {
    var s = String(v);
    if (a.k === 'branch') {
      if (s === '@current') return null;
      if (!(NAME_RE.test(s) || s === 'main')) return fail('badName', [s]);
      if (a.notMain && s.toLowerCase() === 'main') return fail('reserved');
    } else if (a.k === 'code') {
      if (!CODE_RE.test(s)) return fail('badCode', [s]);
    } else if (a.k === 'url') {
      if (!URL_RE.test(s)) return fail('badUrl', [s]);
    } else if (a.k === 'text' || a.k === 'rev') {
      if (s.length > (a.max || 80)) return fail('tooLong', [a.max || 80]);
    }
    return null;
  }

  /** A parse error as one printable line (and its usage, when it has one). */
  function errorLines(err, lang) {
    lang = lang === 'fr' ? 'fr' : 'en';
    var out = [{ k: 'err', t: tr.apply(null, [lang, err.code].concat(err.args || [])) }];
    if (err.suggestion) out.push({ k: 'info', t: tr(lang, 'didYouMean', err.suggestion) });
    if (err.usage) out.push({ k: 'dim', t: tr(lang, 'usage', err.usage) });
    return out;
  }

  /* ---- help ----------------------------------------------------------------------------------------- */
  var GROUPS = {
    en: [['Session', ['status', 'sessions', 'host', 'join', 'leave', 'invite', 'who', 'connect', 'disconnect']],
      ['Copies (branches)', ['branch.list', 'branch.new', 'branch.switch', 'branch.merge', 'branch.delete']],
      ['Versions', ['save', 'versions', 'restore', 'undo', 'redo']],
      ['This screen', ['help', 'clear']]],
    fr: [['Session', ['status', 'sessions', 'host', 'join', 'leave', 'invite', 'who', 'connect', 'disconnect']],
      ['Copies (branches)', ['branch.list', 'branch.new', 'branch.switch', 'branch.merge', 'branch.delete']],
      ['Versions', ['save', 'versions', 'restore', 'undo', 'redo']],
      ['Cet écran', ['help', 'clear']]]
  };
  function pad(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
  /** The help text. With a topic ("branch merge"), that command; without, all of them. */
  function helpLines(topic, lang, surface) {
    lang = lang === 'fr' ? 'fr' : 'en';
    var words = tokenize(topic || '');
    var w = (words.tokens || []).filter(function (x) { return !/^-/.test(x); });
    if (w.length) {
      var sel = select(w);
      // "help branch" -> the whole branch family
      var fam = C.filter(function (c) { return c.names.some(function (n) { return n[0] === w[0].toLowerCase(); }); });
      if (sel && !(fam.length > 1 && w.length === 1)) fam = [sel.cmd];
      if (!fam.length) return errorLines({ code: 'unknown', args: [w[0]], suggestion: suggest(w[0]) }, lang);
      var out = [];
      fam.forEach(function (c) {
        out.push({ k: 'head', t: c.usage });
        out.push({ k: 'info', t: c.desc[lang] });
        if (c.where === 'game' && surface && surface !== 'panel') out.push({ k: 'warn', t: tr(lang, 'needsGame', c.names[0][0]) });
        if (c.danger) out.push({ k: 'dim', t: lang === 'fr' ? 'Demande confirmation (--yes dans un terminal).' : 'Asks for confirmation (--yes in a terminal).' });
        c.ex.forEach(function (e) { out.push({ k: 'dim', t: '  ' + e }); });
      });
      return out;
    }
    var o = [];
    GROUPS[lang].forEach(function (g) {
      o.push({ k: 'head', t: g[0] });
      g[1].forEach(function (id) {
        var c = byId(id);
        var tag = c.where === 'game' && surface && surface !== 'panel' ? (lang === 'fr' ? ' [jeu]' : ' [game]') : '';
        o.push({ k: 'row', t: '  ' + pad(c.usage.length > 44 ? c.names[0].join(' ') : c.usage, 46) + c.desc[lang].split('. ')[0].replace(/\.$/, '') + tag });
      });
    });
    o.push({ k: 'dim', t: lang === 'fr' ? 'Astuce : "help <commande>" explique une commande. Tab complète, les flèches rappellent l\'historique.' : 'Tip: "help <command>" explains one. Tab completes, the arrow keys recall history.' });
    return o;
  }

  /* ---- completion --------------------------------------------------------------------------------------- */
  /** Suggestions for the word being typed. c = {branches:[name], versions:[{revision,label}], lang}.
      Returns {start, items:[{text, hint}], common}: `start` is where the word begins, `common` the
      longest prefix all items share (what Tab inserts). */
  function complete(line, c) {
    c = c || {};
    var s = String(line == null ? '' : line);
    var lang = c.lang === 'fr' ? 'fr' : 'en';
    var parts = s.replace(/^\s+/, '').split(/\s+/);
    var cur = parts.pop();                 // '' when the line is empty or ends with a space
    var start = s.length - cur.length;
    var low = cur.toLowerCase();
    var items = [];
    function add(text, hint) { if (text.toLowerCase().indexOf(low) === 0) items.push({ text: text, hint: hint || '' }); }
    function short(cm) { return cm.desc[lang].split('. ')[0].replace(/\.$/, ''); }
    // words already typed, without options (and without the value of an option that takes one)
    var done = [];
    for (var i = 0; i < parts.length; i++) {
      var w = parts[i];
      if (w === '') continue;
      var fm = /^--([A-Za-z-]+)(=.*)?$/.exec(w);
      if (fm) { if (!fm[2] && Object.prototype.hasOwnProperty.call(FLAG_DEF, fm[1]) && !FLAG_DEF[fm[1]].bool) i += 1; continue; }
      if (/^-[A-Za-z]$/.test(w)) continue;
      done.push(w);
    }
    var sel = done.length ? select(done) : null;
    if (/^-/.test(cur)) {
      (sel ? sel.cmd.flags : []).concat(GLOBAL_FLAGS).forEach(function (f) { add('--' + f); });
    } else if (!done.length) {
      var seen0 = {};
      C.forEach(function (cm) { var w0 = cm.names[0][0]; if (!seen0[w0]) { seen0[w0] = 1; add(w0, short(cm)); } });   // canonical words only, not every alias
    } else {
      var first = done[0].toLowerCase();
      var fam = C.filter(function (x) { return x.names.some(function (n) { return n.length === 2 && n[0] === first; }); });
      if (fam.length && done.length === 1) {
        // the canonical spelling of each sub-command (its first two-word name), not every alias
        fam.forEach(function (x) { for (var ni = 0; ni < x.names.length; ni++) { var n = x.names[ni]; if (n.length === 2 && n[0] === first) { add(n[1], short(x)); break; } } });
      } else if (sel) {
        var rest = done.slice(sel.used);
        var idx = 0;
        for (var q = 0; q < rest.length; q++) {
          var sp0 = sel.cmd.args[idx];
          if (sp0 && sp0.kw && rest[q].toLowerCase() === sp0.kw) continue;
          if (sp0 && sp0.rest) continue;
          idx += 1;
        }
        var spec = sel.cmd.args[idx];
        if (spec && spec.kw) add(spec.kw);
        if (spec && spec.k === 'branch') {
          (c.branches || []).forEach(function (b) { if (!(spec.notMain && b === 'main')) add(b); });
          if (!spec.notMain && (c.branches || []).indexOf('main') < 0) add('main');
        } else if (spec && spec.k === 'rev') {
          add('latest');
          (c.versions || []).forEach(function (v) { add(String(v.revision), v.label || ''); });
        }
      }
    }
    var seenT = {}, uniq = [];
    items.forEach(function (it) { if (!seenT[it.text]) { seenT[it.text] = 1; uniq.push(it); } });
    var common = uniq.length ? uniq[0].text : '';
    uniq.forEach(function (it) { while (common && it.text.toLowerCase().indexOf(common.toLowerCase()) !== 0) common = common.slice(0, -1); });
    return { start: start, items: uniq, common: common };
  }

  /** Words to put back in front of a completion when it contains a space (a quoted label). */
  function quoteIfNeeded(w) { return /\s/.test(w) ? '"' + w.replace(/(["\\])/g, '\\$1') + '"' : w; }

  /* ---- the HTTP executor: browser console and terminal ------------------------------------------------------
     io = { get(path) -> Promise<{status, body}>, post(path, body) -> Promise<{status, body}> }
     ctx = { lang, clientId?, sessionId?, confirmed? (the --yes), surface }
     Resolves {ok, lines:[{k,t}], code?, data?}. Never rejects: a network failure is a result.        */
  function L(k, t) { return { k: k, t: t }; }
  function result(ok, lines, extra) {
    var r = { ok: ok, lines: lines };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) r[k] = extra[k];
    return r;
  }
  function bodyOf(r) { return r && r.body && typeof r.body === 'object' ? r.body : {}; }
  /** What went wrong, in words, from a launcher/server answer. */
  function why(r, lang) {
    var b = bodyOf(r);
    var e = b.error || (r && r.status ? 'HTTP ' + r.status : 'failed');
    if (e === 'admin-token-required' || e === 'admin-denied' || e === 'no-admin-token') return tr(lang, 'needsToken');
    var m = b.message || b.detail;
    if (m) {
      m = String(m);
      // the server's detail is sometimes one bare word (a branch name): keep the code in front of it
      return b.error && !/\s/.test(m) && m !== b.error ? b.error + ' (' + m + ')' : m;
    }
    return String(e);
  }

  function runLauncher(cmd, io, ctx) {
    ctx = ctx || {};
    var lang = ctx.lang === 'fr' ? 'fr' : 'en';
    var id = cmd.id;
    var f = cmd.flags || {};
    var a = cmd.args || {};
    function fail1(text, code) { return result(false, [L('err', text)], { code: code || 'failed' }); }
    function netFail(e) { return fail1(tr(lang, 'unreachable', 'the launcher', (e && e.message) || String(e)), 'unreachable'); }
    function guard(p) { return p.then(null, function (e) { return { status: 0, body: { error: 'unreachable', message: (e && e.message) || String(e) }, netError: true }; }); }
    function GET(p) { return guard(io.get(p)); }
    function POST(p, b) { return guard(io.post(p, b)); }

    if (id === 'help') return Promise.resolve(result(true, helpLines(a.topic, lang, ctx.surface || 'cli')));
    if (id === 'clear') return Promise.resolve(result(true, [], { clear: true }));
    var cdef = byId(id);
    if (cdef && cdef.where === 'game') return Promise.resolve(result(false, [L('err', tr(lang, 'needsGame', cdef.names[0][0]))], { code: 'needs-game' }));
    if (cdef && cdef.danger && !f.yes && !ctx.confirmed) return Promise.resolve(result(false, [L('err', tr(lang, 'needsYes', cdef.names[0].join(' ')))], { code: 'needs-yes' }));

    /* Which game and session do these commands mean? */
    function whoAmI(needSession) {
      return GET('/api/clients').then(function (r) {
        if (r.netError) return { err: netFail(r.body) };
        if (r.status === 403) return { err: fail1(tr(lang, 'needsToken'), 'needs-token') };
        var list = (bodyOf(r).clients || []).filter(function (c) { return c && c.clientId; });
        var inSess = list.filter(function (c) { return c.sessionId; });
        var pick = null;
        if (f.client || ctx.clientId) {
          var want = f.client || ctx.clientId;
          for (var i = 0; i < list.length; i++) if (list[i].clientId === want) pick = list[i];
          if (!pick) pick = { clientId: want, sessionId: '' };
        } else if (f.session || ctx.sessionId) {
          var ws = f.session || ctx.sessionId;
          for (var j = 0; j < inSess.length; j++) if (inSess[j].sessionId === ws) { pick = inSess[j]; break; }
          if (!pick) pick = { clientId: '', sessionId: ws };
        } else if (inSess.length === 1) pick = inSess[0];
        else if (inSess.length > 1) return { err: fail1(tr(lang, 'manyGames', inSess.map(function (c) { return c.clientId; }).join(', ')), 'many-games') };
        else if (list.length === 1) pick = list[0];
        var out = { clientId: pick ? pick.clientId : '', sessionId: (f.session || ctx.sessionId || (pick && pick.sessionId) || ''), clients: list };
        if (needSession && !out.sessionId) return { err: fail1(list.length ? tr(lang, 'needsSession') : tr(lang, 'noGame'), 'no-session') };
        return out;
      });
    }
    function git(sessionId) { return GET('/api/git?sessionId=' + encodeURIComponent(sessionId)); }
    function myBranch(g, clientId) {
      var ms = bodyOf(g).members || bodyOf(g).players || [];
      for (var i = 0; i < ms.length; i++) if (ms[i].clientId === clientId) return ms[i].branch || 'main';
      return 'main';
    }
    function console1(action, extra, me) {
      var b = { action: action, sessionId: me.sessionId };
      if (me.clientId) b.clientId = me.clientId;
      for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) b[k] = extra[k];
      return POST('/api/console', b);
    }
    function answer(r, okText) {
      var b = bodyOf(r);
      if (r.netError) return netFail(b);
      if (b.ok === false || (r.status >= 400 && b.ok !== true)) return result(false, [L('err', tr(lang, 'refused', why(r, lang)))], { code: b.error || 'refused', data: b.data });
      return result(true, okText ? [L('ok', okText)] : [], { data: b.data !== undefined ? b.data : b });
    }
    function revOfSaved(b) { return typeof b.revision === 'number' ? b.revision : (b.data && typeof b.data.revision === 'number' ? b.data.revision : '?'); }
    function swap(name, cur) { return name === '@current' ? cur : name; }

    if (id === 'status') {
      return Promise.all([GET('/api/health'), GET('/api/config'), GET('/api/launch/state'), GET('/api/clients')]).then(function (rs) {
        var lines = [];
        var h = rs[0], cfgR = bodyOf(rs[1]), st = bodyOf(rs[2]), cl = rs[3];
        if (rs[1].netError) return netFail(rs[1].body);
        var up = bodyOf(h).ok === true;
        lines.push(L(up ? 'ok' : 'err', 'server    ' + (cfgR.serverUrl || '?') + '  ' + (up ? 'up' : 'unreachable')));
        lines.push(L('info', 'admin     ' + (cfgR.adminTokenSet ? 'token set' : 'no token (read-only views and join by code only)')));
        var gm = st.message || st.state;
        if (gm) lines.push(L('info', 'game      ' + gm));
        var list = cl.status === 200 ? (bodyOf(cl).clients || []) : null;
        if (list === null) lines.push(L('dim', 'clients   ' + (cl.status === 403 ? '(needs the admin token)' : '(unknown)')));
        else if (!list.length) lines.push(L('dim', 'clients   ' + tr(lang, 'noGame')));
        else {
          list.forEach(function (c) { lines.push(L('info', 'client    ' + c.clientId + (c.sessionId ? '  in session ' + c.sessionId : '  waiting (not in a session)'))); });
        }
        var withSession = (list || []).filter(function (c) { return c.sessionId; });
        if (withSession.length === 1) {
          return git(withSession[0].sessionId).then(function (g) {
            if (g.status === 200) lines.push(L('info', 'branch    ' + myBranch(g, withSession[0].clientId) + '  (revision ' + (bodyOf(g).revision || 0) + ')'));
            return result(up, lines, { data: { server: cfgR.serverUrl, up: up, clients: list } });
          });
        }
        return result(up, lines, { data: { server: cfgR.serverUrl, up: up, clients: list } });
      });
    }
    if (id === 'sessions') {
      return GET('/api/sessions').then(function (r) {
        if (r.netError) return netFail(r.body);
        var b = bodyOf(r);
        if (r.status !== 200) return fail1(why(r, lang));
        var rows = (b.privileged && b.managed && b.managed.length ? b.managed : (b.sessions || []));
        if (!rows.length) return result(true, [L('dim', lang === 'fr' ? '(aucune session)' : '(no sessions)')], { data: rows });
        var codes = b.codes || {};
        return result(true, rows.map(function (s) {
          var code = codes[s.sessionId] ? '  code ' + codes[s.sessionId] : '';
          return L('row', pad(s.title || s.sessionId, 26) + pad((s.players || 0) + '/' + (s.maxPlayers || '?') + ' players', 14) + ' rev ' + (s.revision || 0) + code + (s.hasPassword ? '  [password]' : ''));
        }), { data: rows });
      });
    }
    if (id === 'host' || id === 'join') {
      var body = { fromOpenEden: true, onlyIfRunning: !ctx.launch, autoEden: false };
      if (id === 'join') { if (a.code.indexOf('_') >= 0) body.sessionId = a.code; else body.code = a.code; if (f.password) body.password = f.password; }
      else {
        body.role = 'host'; body.host = true;
        if (a.title) body.title = a.title;
        body.visibility = f.private ? 'private' : 'public';
        if (f.max) body.maxPlayers = f.max;
        if (f.password) body.password = f.password;
        if (f.world) body.world = f.world;
      }
      return POST('/api/play', body).then(function (r) {
        var b = bodyOf(r);
        if (r.netError) return netFail(b);
        if (r.status >= 400 || b.ok === false) return result(false, [L('err', tr(lang, 'refused', why(r, lang)))], { code: b.error || 'refused', data: b });
        var lines = [L('ok', tr(lang, 'sent'))];
        if (b.code) lines.push(L('info', (lang === 'fr' ? 'Code d\'invitation : ' : 'Join code: ') + b.code));
        return result(true, lines, { data: b });
      });
    }
    if (id === 'who' || id === 'invite' || id === 'branch.list' || id === 'versions') {
      return whoAmI(true).then(function (me) {
        if (me.err) return me.err;
        if (id === 'invite') {
          return GET('/api/sessions').then(function (r) {
            if (r.netError) return netFail(r.body);
            var code = (bodyOf(r).codes || {})[me.sessionId];
            if (!code) return result(true, [L('info', 'session ' + me.sessionId), L('dim', lang === 'fr' ? 'Pas de code visible (jeton admin requis).' : 'No code visible (needs the admin token).')], { data: { sessionId: me.sessionId } });
            return result(true, [L('ok', (lang === 'fr' ? 'Code d\'invitation : ' : 'Join code: ') + code)], { data: { code: code, sessionId: me.sessionId } });
          });
        }
        return git(me.sessionId).then(function (g) {
          var b = bodyOf(g);
          if (g.netError) return netFail(b);
          if (g.status !== 200 || b.error) return fail1(why(g, lang));
          if (id === 'who') {
            var ms = b.members || b.players || [];
            if (!ms.length) return result(true, [L('dim', '(nobody)')]);
            return result(true, ms.map(function (m) { return L('row', pad(m.name || m.clientId, 22) + pad(m.role || '', 9) + (m.branch || 'main') + (m.clientId === me.clientId ? '   <- you' : '')); }), { data: ms });
          }
          if (id === 'versions') {
            var sn = (b.snapshots || []).slice().sort(function (x, y) { return y.revision - x.revision; });
            if (!sn.length) return result(true, [L('dim', lang === 'fr' ? '(aucune version enregistrée)' : '(no saved versions)')], { data: sn });
            return result(true, sn.map(function (s) { return L('row', pad('#' + s.revision, 8) + pad(s.label || '-', 28) + (s.branch || 'main')); }), { data: sn });
          }
          var cur = myBranch(g, me.clientId);
          var by = b.byBranch || {};
          return result(true, (b.branches || []).map(function (br) {
            var here = by[br.name] || [];
            return L('row', (br.name === cur ? '* ' : '  ') + pad(br.name, 22) + pad('#' + br.base + '..#' + br.head, 14) + pad(br.commits + ' ops', 9) + (here.length ? here.join(', ') : ''));
          }), { data: { branches: b.branches, current: cur, byBranch: by } });
        });
      });
    }
    if (id === 'branch.new' || id === 'branch.switch' || id === 'branch.merge' || id === 'branch.delete' || id === 'save' || id === 'restore') {
      return whoAmI(true).then(function (me) {
        if (me.err) return me.err;
        var needCur = a.from === '@current' || a.into === '@current' || a.name === '@current';
        var curP = needCur ? git(me.sessionId).then(function (g) { return myBranch(g, me.clientId); }) : Promise.resolve('main');
        return curP.then(function (cur) {
          if (id === 'branch.new') {
            return console1('branch.create', { name: a.name, from: swap(a.from, cur) }, me).then(function (r) {
              return answer(r, lang === 'fr' ? 'Copie "' + a.name + '" créée à partir de ' + swap(a.from, cur) + '. Elle ne vous a pas déplacé : "branch switch ' + a.name + '".' : 'Copy "' + a.name + '" created from ' + swap(a.from, cur) + '. You did not move: "branch switch ' + a.name + '".');
            });
          }
          if (id === 'branch.switch') return console1('branch.switch', { name: a.name }, me).then(function (r) { return answer(r, lang === 'fr' ? 'Vous travaillez maintenant sur "' + a.name + '". Les autres restent où ils sont.' : 'You now work on "' + a.name + '". The others stay where they are.'); });
          if (id === 'branch.delete') return console1('branch.delete', { name: a.name }, me).then(function (r) { return answer(r, lang === 'fr' ? 'Copie "' + a.name + '" supprimée.' : 'Copy "' + a.name + '" deleted.'); });
          if (id === 'branch.merge') {
            var from = swap(a.from, cur), into = swap(a.into, cur);
            if (from === into) return fail1(tr(lang, 'extra', from + ' into ' + into), 'bad-merge');
            return console1('branch.merge', { from: from, into: into, strategy: f.strategy || 'fail' }, me).then(function (r) {
              var b = bodyOf(r);
              if (r.netError) return netFail(b);
              var dd = b.data || {};
              if (b.ok === false) {
                var lines = [L('err', tr(lang, 'refused', why(r, lang)))];
                (dd.report || []).slice(0, 12).forEach(function (x) { lines.push(L('dim', '  ' + x)); });
                if ((dd.report || []).length) lines.push(L('info', lang === 'fr' ? 'Relancez avec --strategy ours (garder la cible) ou theirs (prendre la source).' : 'Run again with --strategy ours (keep the target) or theirs (take the source).'));
                return result(false, lines, { code: b.error, data: dd });
              }
              var ok = [L('ok', (lang === 'fr' ? 'Rapporté : ' : 'Brought back: ') + from + ' -> ' + into + ' (' + (dd.applied || 0) + ' ' + (lang === 'fr' ? 'changements' : 'changes') + ', ' + (dd.summary || 'no conflicts') + ')')];
              (dd.report || []).slice(0, 12).forEach(function (x) { ok.push(L('dim', '  ' + x)); });
              return result(true, ok, { data: dd });
            });
          }
          if (id === 'save') return console1('snapshot.save', { label: a.label || '' }, me).then(function (r) { var b = bodyOf(r); return answer(r, lang === 'fr' ? 'Version enregistrée (révision ' + revOfSaved(b) + ').' : 'Version saved (revision ' + revOfSaved(b) + ').'); });
          // restore: resolve the reference against the saved versions
          return git(me.sessionId).then(function (g) {
            var curB = myBranch(g, me.clientId);
            var sn = (bodyOf(g).snapshots || []);
            var want = null;
            var ref = a.ref || {};
            if (ref.rev !== undefined) sn.forEach(function (s) { if (s.revision === ref.rev) want = s; });
            else if (ref.label) sn.forEach(function (s) { if (String(s.label || '').toLowerCase() === ref.label.toLowerCase()) want = s; });
            else sn.forEach(function (s) { var mine = !s.branch || s.branch === curB; if (!mine) return; if (!want || s.revision > want.revision) want = s; });
            if (!want && ref.rev !== undefined) want = { revision: ref.rev, label: '' };
            if (!want) return fail1(tr(lang, 'noVersion', ref.label || (ref.rev !== undefined ? '#' + ref.rev : 'latest')), 'no-version');
            return console1('snapshot.restore', { rev: want.revision }, me).then(function (r) { return answer(r, lang === 'fr' ? 'Retour à la version ' + (want.label || '') + ' #' + want.revision + ' sur "' + curB + '".' : 'Back to version ' + (want.label || '') + ' #' + want.revision + ' on "' + curB + '".'); });
          });
        });
      });
    }
    return Promise.resolve(fail1(tr(lang, 'unknown', id), 'unknown'));
  }

  return {
    MAX_LINE: MAX_LINE, NAME_RE: NAME_RE, STRATEGIES: STRATEGIES,
    COMMANDS: C, byId: byId,
    tokenize: tokenize, parse: parse, errorLines: errorLines, suggest: suggest,
    complete: complete, quoteIfNeeded: quoteIfNeeded, helpLines: helpLines,
    runLauncher: runLauncher, tr: tr
  };
});
