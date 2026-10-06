    // The page's whole vocabulary, in one place, checked by name.
    //
    //   [_name, _args] call EEM_fnc_panelCall   -> a HashMap (or a value) that is
    //                                              sent back as the call's answer
    //
    // This is NOT a place where the page is trusted. Anyone who can run
    // JavaScript in the page can call every name below with any arguments, so
    // each handler re-checks the types it reads, validates what it forwards,
    // and asks the SERVER for anything that matters: the server decides. The
    // server is the authority (AGENTS 2); the page only expresses an intent.
    //
    // A name that is not in this switch is answered with {ok:false,
    // error:"unknown-method"} and logged. Nothing here reaches the engine
    // through a string built from page text: the few values that become part of
    // a message go through EEM_fnc_valToJson, which escapes them.
    //
    // Two vocabularies live here.
    //   * The plain ones (connect, verify, copy, view, close, query ...): one small
    //     handler each, below.
    //   * K5, the actions of the panel's views (lobby.*, branch.*, snapshot.*,
    //     identity.set, content.missing, camera.goto, console.open). Each takes ONE
    //     HashMap and answers {ok:true,data} or {ok:false,error,message}; the page
    //     shows the message as it is. The work is done by EEM_fnc_act*, owned by
    //     the addon core; EEM_fnc_panelAct calls them and answers "not-implemented"
    //     for one that does not exist, so a missing function is a visible error and
    //     never a silent button. The page has already asked the user to confirm the
    //     destructive ones (branch.switch, branch.delete, snapshot.restore).
    params [["_name", "", [""]], ["_args", [], [[]]]];
    private _ok = createHashMapFromArray [["ok", true]];
    private _res = createHashMapFromArray [["ok", false], ["error", "unknown-method"]];
    private _connected = missionNamespace getVariable ["EEM_connected", false];
    if !(_connected isEqualType false) then { _connected = false; };
    // Transport started but the socket is down (no server): the page must see
    // "offline" and draw its retry state, not wait 10 s for an answer that cannot come.
    if ((missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo false) then { _connected = false; };

    switch (_name) do {
        case "ping": {
            private _echo = _args param [0, "", [""]];
            uiNamespace setVariable ["EEM_panelPings", (uiNamespace getVariable ["EEM_panelPings", 0]) + 1];
            _res = createHashMapFromArray [["ok", true], ["pong", _echo]];
        };
        case "log": {
            private _line = _args param [0, "", [""]];
            if ((count _line) > 300) then { _line = _line select [0, 300]; };
            uiNamespace setVariable ["EEM_panelLastLog", _line];
            diag_log text format ["[EEM-PAGE] %1", _line];
            _res = _ok;
        };
        case "info": {
            _res = [] call EEM_fnc_panelInfo;
        };
        case "view": {
            // The page tells SQF which view it is on (so a reopen and the autotest
            // can see it). It does not go through menuTab: that pushes "nav" back
            // to the page, which would navigate to the view it is already on.
            private _v = _args param [0, 0, [0]];
            if ((_v < 0) || {_v > 9}) then { _v = 0; };
            missionNamespace setVariable ["EEM_menuTab", _v];
            _res = _ok;
        };
        case "close": {
            [] call EEM_fnc_menuClose;
            _res = _ok;
        };
        // ---- data: forwarded as contract C1 ui.query -------------------------
        case "query": {
            private _view = _args param [0, "", [""]];
            private _prm = _args param [1, createHashMap, [createHashMap]];
            private _rid = _args param [2, -1, [0]];
            if !(_view in ["status", "sessions", "git", "activity", "history", "clients"]) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "bad-view"]];
            };
            if (_rid < 0) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "bad-request-id"]];
            };
            if (!_connected) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "offline"]];
            };
            private _qs = _prm getOrDefault ["sessionId", ""];
            if !(_qs isEqualType "") then { _qs = ""; };
            if (_qs == "") then { _qs = missionNamespace getVariable ["EEM_sessionId", ""]; };
            private _lim = _prm getOrDefault ["limit", 60];
            if !(_lim isEqualType 0) then { _lim = 60; };
            if (_lim < 1) then { _lim = 1; };
            if (_lim > 200) then { _lim = 200; };
            private _qp = createHashMap;
            if (_qs != "") then { _qp set ["sessionId", _qs]; };
            _qp set ["limit", _lim];
            // history only: which branch, and which entity. Both are optional strings;
            // the server validates them and answers unknown-branch / bad-request.
            private _qb = _prm getOrDefault ["branch", ""];
            if !(_qb isEqualType "") then { _qb = ""; };
            if (_qb != "") then { _qp set ["branch", _qb]; };
            private _qe = _prm getOrDefault ["entityId", ""];
            if !(_qe isEqualType "") then { _qe = ""; };
            if (_qe != "") then { _qp set ["entityId", _qe]; };
            private _cid = missionNamespace getVariable ["EEM_clientId", ""];
            private _qm = createHashMapFromArray [["v", 1], ["kind", "ui.query"], ["reqId", _rid], ["view", _view], ["params", _qp], ["clientId", _cid], ["caps", ["frag"]]];
            ["EEM", "send", [([_qm] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
            _res = createHashMapFromArray [["ok", true], ["sent", true]];
        };
        // ---- read-only: what Eden has selected, as EEM uuids -------------------
        // The History view asks "who changed the object I am looking at". The
        // selection never leaves the machine: only the page reads it, and the page
        // then queries the SERVER with one uuid. Nothing is selected, written or sent.
        case "selection": {
            if (!is3DEN) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "needs-eden"], ["message", (["panel.msg.needsEden"] call EEM_fnc_tr)]];
            };
            private _uuids = [];
            private _sel = call EEM_fnc_selectedAll;
            private _n = count _sel;
            {
                if ((count _uuids) < 16) then {
                    private _u = [get3DENEntityID _x] call EEM_fnc_uuidOfEden;
                    if (_u != "") then { _uuids pushBack _u; };
                };
            } forEach _sel;
            private _d = createHashMapFromArray [["uuids", _uuids], ["selected", _n]];
            _res = createHashMapFromArray [["ok", true], ["data", _d]];
        };
        // ---- connection ---------------------------------------------------------
        case "connect": {
            [] call EEM_fnc_menuConnect;
            _res = _ok;
        };
        case "reconnect": {
            [] call EEM_fnc_menuReconnect;
            _res = _ok;
        };
        case "disconnect": {
            [] call EEM_fnc_menuDisconnect;
            missionNamespace setVariable ["EEM_sessionId", ""];
            _res = _ok;
        };
        // ---- K5: the actions of the views ---------------------------------------
        // Every one is answered by EEM_fnc_panelAct (see there). The argument is a
        // HashMap; anything else becomes an empty one and the act function refuses it.
        case "lobby.create": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "lobby.join": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "lobby.leave": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "branch.create": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "branch.switch": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "branch.merge": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "branch.delete": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "snapshot.save": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "snapshot.list": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "snapshot.diff": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "snapshot.restore": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "save.sqm": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "save.backup": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "save.list": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "save.restore": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "identity.set": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        case "content.missing": {
            _res = [_name, _args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelAct;
        };
        // Implemented here, not by the act functions: both are panel-only.
        case "camera.goto": {
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelGoto;
        };
        case "console.open": {
            // One implementation: actConsoleOpen validates the view and opens it.
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_actConsoleOpen;
        };
        case "server.set": {
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_actServerSet;
        };
        case "prefs.set": {
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_actPrefsSet;
        };
        // ---- helpers and the plain vocabulary ---------------------------------
        case "verify": {
            if (!is3DEN) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "needs-eden"], ["message", (["panel.msg.needsEden"] call EEM_fnc_tr)]];
            };
            [] call EEM_fnc_menuVerify;
            _res = _ok;
        };
        // ---- helpers --------------------------------------------------------------
        case "copyInfo": {
            [] call EEM_fnc_menuCopyInfo;
            _res = _ok;
        };
        case "copy": {
            private _tx = _args param [0, "", [""]];
            // Second argument: the page saw a trusted click (a user gesture). A
            // script that calls the bridge on its own cannot set it honestly, so
            // the clipboard is never written without one.
            private _gesture = _args param [1, false, [true]];
            if ((count _tx) > 300) then { _tx = _tx select [0, 300]; };
            // The page copies only what it shows (see the whitelist below); refuse anything else.
            if (!(_gesture isEqualTo true)) exitWith {
                diag_log "[EEM] panelCall: copy refused, no user gesture";
                _res = createHashMapFromArray [["ok", false], ["error", "no-gesture"]];
            };
            // Allowed: an https URL, the repository address, the server start command
            // and the server address the panel itself shows (EEM_menuUrl).
            private _shownUrl = missionNamespace getVariable ["EEM_menuUrl", ""];
            if (((_tx select [0, 8]) == "https://") || {_tx == "github.com/FreeProject089/EdenEditorMultiplayer"} || {_tx == "node server/src/index.ts"} || {(_shownUrl != "") && {_tx == _shownUrl}}) then { copyToClipboard _tx; };
            _res = _ok;
        };
        default {
            diag_log text format ["[EEM] panelCall: unknown method %1", _name];
        };
    };
    _res
