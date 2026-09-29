// GENERATED FILE - do not edit.
// Source: i18n/strings.json   Regenerate: node tools/gen_i18n.cjs

export const LANGS = ["en","fr"];

export const STRINGS = {
  "en": {
    "action.close": "Close",
    "msg.alreadyConnected": "already connected",
    "msg.connecting": "connecting...",
    "msg.disconnected": "disconnected (local editing continues offline)",
    "msg.nothingToUndo": "nothing of mine to undo",
    "msg.nothingToRedo": "nothing to redo",
    "msg.cannotInvert": "cannot invert my last op (unsupported type) - kept",
    "msg.undoSubmitted": "undo submitted (my last change)",
    "msg.redoSubmitted": "redo submitted",
    "msg.desync": "DESYNC detected vs server - open EEM menu to restore a snapshot",
    "msg.snapshotSaved": "snapshot saved rev %1 (%2)",
    "msg.snapshotsKnown": "%1 snapshots known (see RPT)",
    "msg.joined": "joined %1 (session %2)",
    "msg.joinedMissingMods": "joined %1 - missing mods: %2",
    "msg.joinRefused": "join refused: %1",
    "msg.sessionCreated": "session created: %1",
    "msg.branchSwitched": "branch -> %1",
    "msg.merged": "merged %1 (%2 op(s)%3)",
    "msg.mergeRefused": "merge REFUSED - %1 conflict(s); main untouched",
    "msg.reverted": "reverted to rev %1 (%2 op(s))",
    "msg.snapshotReceived": "snapshot received - restoring mission...",
    "msg.restoring": "restoring snapshot rev %1...",
    "msg.restored": "restored rev %1",
    "msg.restoreNoState": "restore: snapshot has no state",
    "msg.verifySent": "sync verification sent - watch for ok/mismatch",
    "msg.snapshotRequested": "snapshot requested",
    "msg.snapshotListRequested": "snapshot list requested (see RPT)",
    "msg.docsOpened": "documentation opened in the launcher (%1)",
    "ui.title": "Control window",
    "ui.tooltip": "Open the full web interface in a browser window",
    "msg.docsUnavailable": "launcher not reachable. Docs: docs\\%1.md in the repository",
    "msg.copied": "version info copied to the clipboard - paste it in the report",
    "msg.createNeedsName": "merge needs a branch name, and an optional strategy: ours (default), theirs, fail",
    "msg.createHowto": "from the console: [] call EEM_fnc_menuBranchMerge with (name) and (ours|theirs|fail)",
    "msg.switchNeedsName": "switch needs a branch name, otherwise it would rebuild the mission into the branch you are already on",
    "msg.switchHowtoList": "list them with [] call EEM_fnc_menuBranches, then from the console:",
    "msg.switchHowto": "[] call EEM_fnc_menuBranchSwitch with (name)",
    "msg.alreadyOnBranch": "already on %1: nothing to switch, mission left untouched",
    "msg.switchConfirm": "switch to %1 REBUILDS the mission. Press it again within 8s to confirm",
    "msg.switching": "switching to %1 (mission will be rebuilt)...",
    "msg.merging": "merging %1 (strategy %2)...",
    "msg.creatingBranch": "creating branch %1...",
    "msg.restoreConfirm": "restore REPLACES this mission with the latest server snapshot. Press it again within 8s to confirm",
    "msg.branches": "branches: %1",
    "msg.requestingBranches": "requesting branch list...",
    "tools.addon": "EEM Addon %1"
  },
  "fr": {
    "action.close": "Fermer",
    "msg.alreadyConnected": "deja connecte",
    "msg.connecting": "connexion...",
    "msg.disconnected": "deconnecte (l'edition locale continue hors ligne)",
    "msg.nothingToUndo": "rien de moi a annuler",
    "msg.nothingToRedo": "rien a retablir",
    "msg.cannotInvert": "impossible d'inverser ma derniere operation (type non supporte) - conserve",
    "msg.undoSubmitted": "annulation soumise (ma derniere modification)",
    "msg.redoSubmitted": "retablissement soumis",
    "msg.desync": "DESYNC detectee avec le serveur - ouvrez le menu EEM pour restaurer un snapshot",
    "msg.snapshotSaved": "snapshot enregistre rev %1 (%2)",
    "msg.snapshotsKnown": "%1 snapshots connus (voir RPT)",
    "msg.joined": "rejoint %1 (session %2)",
    "msg.joinedMissingMods": "rejoint %1 - mods manquants : %2",
    "msg.joinRefused": "rejoint refuse : %1",
    "msg.sessionCreated": "session creee : %1",
    "msg.branchSwitched": "branche -> %1",
    "msg.merged": "fusionne %1 (%2 op(s)%3)",
    "msg.mergeRefused": "fusion REFUSEE - %1 conflit(s) ; main intact",
    "msg.reverted": "retabli a la rev %1 (%2 op(s))",
    "msg.snapshotReceived": "snapshot recu - restauration de la mission...",
    "msg.restoring": "restauration du snapshot rev %1...",
    "msg.restored": "rev %1 restauree",
    "msg.restoreNoState": "restauration : le snapshot n'a pas d'etat",
    "msg.verifySent": "verification de synchronisation envoyee - attendez ok/mismatch",
    "msg.snapshotRequested": "snapshot demande",
    "msg.snapshotListRequested": "liste des snapshots demandee (voir RPT)",
    "msg.docsOpened": "documentation ouverte dans le launcher (%1)",
    "ui.title": "Fenetre de controle",
    "ui.tooltip": "Ouvrir l'interface web complete dans une fenetre de navigateur",
    "msg.docsUnavailable": "launcher injoignable. Docs : docs\\%1.md dans le depot",
    "msg.copied": "infos de version copiees dans le presse-papier - collez-les dans le rapport",
    "msg.createNeedsName": "la fusion demande un nom de branche, et une strategie facultative : ours (defaut), theirs, ou fail",
    "msg.createHowto": "depuis la console : [] call EEM_fnc_menuBranchMerge with (nom) et (ours|theirs|fail)",
    "msg.switchNeedsName": "le changement demande un nom de branche, sinon il reconstruirait la mission dans la branche ou vous etes deja",
    "msg.switchHowtoList": "listez-les avec [] call EEM_fnc_menuBranches, puis depuis la console :",
    "msg.switchHowto": "[] call EEM_fnc_menuBranchSwitch with (nom)",
    "msg.alreadyOnBranch": "deja sur %1 : rien a changer, la mission est intacte",
    "msg.switchConfirm": "passer a %1 RECONSTRUIT la mission. Appuyez encore dans les 8s pour confirmer",
    "msg.switching": "passage a %1 (la mission sera reconstruite)...",
    "msg.merging": "fusion de %1 (strategie %2)...",
    "msg.creatingBranch": "creation de la branche %1...",
    "msg.restoreConfirm": "la restauration REMPLACE cette mission par le dernier snapshot du serveur. Appuyez encore dans les 8s pour confirmer",
    "msg.branches": "branches : %1",
    "msg.requestingBranches": "demande de la liste des branches...",
    "tools.addon": "EEM Addon %1"
  }
};

/** Current language, defaulting to the launcher locale then English. */
let current = "en";
export function setLang(l) {
  if (LANGS.includes(l)) current = l;
}
export function getLang() { return current; }

/**
 * Look up a key and substitute %1..%9. An unknown key returns the key itself:
 * a blank label is undebuggable, a key name is not.
 */
export function t(key, ...args) {
  const s = STRINGS[current]?.[key] ?? STRINGS.en[key] ?? key;
  if (!args.length) return s;
  return s.replace(/%\d/g, (m) => {
    const i = Number(m.slice(1)) - 1;
    return i < args.length && args[i] !== undefined ? String(args[i]) : "";
  });
}
