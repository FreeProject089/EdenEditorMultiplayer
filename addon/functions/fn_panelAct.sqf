    // K5 dispatcher: one panel action -> the EEM_fnc_act* function that does it.
    //
    //   [_name, _argsHashMap] call EEM_fnc_panelAct   -> HashMap {ok, data | error, message}
    //
    // The act functions belong to the addon core (each is called as
    // [argsHashMap] call EEM_fnc_actX and answers a HashMap with ok / data /
    // error / message). This file only finds the function, refuses politely when
    // it does not exist, and makes sure what goes back to the page is a HashMap
    // with a boolean "ok".
    //
    // A function that is not there is NOT a silent no-op (AGENTS 4.7): the page
    // is told {ok:false, error:"not-implemented"} with a message, and the RPT
    // gets a line, so a button wired to something that has not landed yet says
    // so on screen.
    //
    // The name of the function is looked up as a string constant chosen HERE,
    // never assembled from the page's text: the page picks a case, not a name.
    params [["_name", "", [""]], ["_a", createHashMap, [createHashMap]]];
    private _fn = "";
    private _code = 0;
    private _r = 0;
    switch (_name) do {
        case "lobby.create": { _fn = "EEM_fnc_actLobbyCreate"; };
        case "lobby.join": { _fn = "EEM_fnc_actLobbyJoin"; };
        case "lobby.leave": { _fn = "EEM_fnc_actLobbyLeave"; };
        case "branch.create": { _fn = "EEM_fnc_actBranchCreate"; };
        case "branch.switch": { _fn = "EEM_fnc_actBranchSwitch"; };
        case "branch.merge": { _fn = "EEM_fnc_actBranchMerge"; };
        case "branch.delete": { _fn = "EEM_fnc_actBranchDelete"; };
        case "snapshot.save": { _fn = "EEM_fnc_actSnapshotSave"; };
        case "snapshot.list": { _fn = "EEM_fnc_actSnapshotList"; };
        case "snapshot.diff": { _fn = "EEM_fnc_actSnapshotDiff"; };
        case "snapshot.restore": { _fn = "EEM_fnc_actSnapshotRestore"; };
        case "save.sqm": { _fn = "EEM_fnc_saveSqm"; };
        case "save.backup": { _fn = "EEM_fnc_saveBackup"; };
        case "save.list": { _fn = "EEM_fnc_saveList"; };
        case "save.disk": { _fn = "EEM_fnc_saveDisk"; };
        case "export.history": { _fn = "EEM_fnc_exportHistory"; };
        case "save.restore": { _fn = "EEM_fnc_saveRestore"; };
        case "identity.set": { _fn = "EEM_fnc_actIdentitySet"; };
        case "content.missing": { _fn = "EEM_fnc_actContentMissing"; };
        default {};
    };
    if (_fn == "") exitWith {
        diag_log text format ["[EEM] panelAct: unknown action %1", _name];
        createHashMapFromArray [["ok", false], ["error", "unknown-method"], ["message", (["panel.err.unknownMethod"] call EEM_fnc_tr)]]
    };
    // Outside Eden (main-menu window) there is no 3DEN world: anything that reads or
    // writes one is refused with the reason. Leaving a lobby, the identity and the
    // listing views stay available.
    if (!is3DEN && {!(_name in ["lobby.leave", "identity.set", "snapshot.list", "save.list"])}) exitWith {
        diag_log text format ["[EEM] panelAct: %1 refused, not in Eden", _name];
        createHashMapFromArray [["ok", false], ["error", "needs-eden"], ["message", (["panel.msg.needsEden"] call EEM_fnc_tr)]]
    };
    _code = missionNamespace getVariable [_fn, 0];
    if !(_code isEqualType {}) exitWith {
        diag_log text format ["[EEM] panelAct: %1 is not defined, %2 answered not-implemented", _fn, _name];
        createHashMapFromArray [["ok", false], ["error", "not-implemented"], ["message", (["panel.msg.actMissing", _fn] call EEM_fnc_tr)]]
    };
    // The page's per-call id travels in the argument map; fn_actReqId consumes it.
    missionNamespace setVariable ["EEM_actReqId", _a getOrDefault ["reqId", ""]];
    _r = [_a] call _code;
    missionNamespace setVariable ["EEM_actReqId", ""];
    if !(_r isEqualType createHashMap) exitWith {
        diag_log text format ["[EEM] panelAct: %1 returned something that is not a HashMap", _fn];
        createHashMapFromArray [["ok", false], ["error", "bad-result"], ["message", (["panel.msg.actBadResult", _fn] call EEM_fnc_tr)]]
    };
    private _okv = _r getOrDefault ["ok", true];
    if !(_okv isEqualType true) then { _r set ["ok", true]; };
    if (!(_r getOrDefault ["ok", true])) then {
        diag_log text format ["[EEM] panelAct: %1 failed: %2", _name, _r getOrDefault ["error", "?"]];
    };
    // A mutation changes what the views show: stamp the panel dirty NOW, so the page
    // re-queries even if the server's own event is late, lost or never sent (an act
    // answers "requested" at once; the data lands later). The read-only ones do not
    // stamp: the content view calls content.missing on every draw, which would loop.
    if ((_r getOrDefault ["ok", true]) && {_name in ["lobby.create", "lobby.join", "lobby.leave", "branch.create", "branch.switch", "branch.merge", "branch.delete", "snapshot.save", "snapshot.restore", "identity.set"]}) then {
        uiNamespace setVariable ["EEM_panelDirtyAt", diag_tickTime];
    };
    _r
