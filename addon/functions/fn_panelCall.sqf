    // Every call the panel page can make, dispatched by name.
    //   [_name, _args] call EEM_fnc_panelCall   -> the call's answer (usually a HashMap)
    // The page is not trusted: any script in it can call any name with any arguments.
    // Handlers re-check types and leave decisions to the server. Unknown names answer
    // "unknown-method". Page text never reaches the engine unescaped (EEM_fnc_valToJson).
    // View actions (lobby.*, branch.*, snapshot.*...) take one HashMap and go through
    // EEM_fnc_panelAct. The page confirms destructive ones before calling.
    params [["_name", "", [""]], ["_args", [], [[]]]];
    private _ok = createHashMapFromArray [["ok", true]];
    private _res = createHashMapFromArray [["ok", false], ["error", "unknown-method"]];
    private _connected = missionNamespace getVariable ["EEM_connected", false];
    if !(_connected isEqualType false) then { _connected = false; };
    // Socket down: report offline at once rather than let the page wait for a timeout.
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
            // Records the page's current view. Not via menuTab, which would push
            // "nav" back to the page.
            private _v = _args param [0, 0, [0]];
            if ((_v < 0) || {_v > 9}) then { _v = 0; };
            missionNamespace setVariable ["EEM_menuTab", _v];
            _res = _ok;
        };
        case "close": {
            [] call EEM_fnc_menuClose;
            _res = _ok;
        };
        // Data, forwarded as ui.query.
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
            // History only: optional branch and entity, validated by the server.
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
        // Read-only: the Eden selection as EEM uuids, for the History view.
        // Nothing is written or sent.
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
        // Select an object and put the camera 14 m behind and 9 m above it. Nothing is sent.
        // Unverified in Arma (same calls as panelGoto).
        case "entity.focus": {
            private _fa = _args param [0, createHashMap, [createHashMap]];
            private _fe = _fa getOrDefault ["entityId", ""];
            if !(_fe isEqualType "") then { _fe = ""; };
            if (!is3DEN) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "needs-eden"], ["message", (["panel.msg.needsEden"] call EEM_fnc_tr)]];
            };
            if ((_fe == "") || {(count _fe) > 64}) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "bad-request"], ["message", (["panel.msg.needArg", "entityId"] call EEM_fnc_tr)]];
            };
            private _fo = [_fe] call EEM_fnc_edenOfUuid;
            if ((isNull _fo) || {!(_fo isEqualType objNull)}) exitWith {
                diag_log text format ["[EEM] entity.focus: %1 is not an object of this scene", _fe];
                _res = createHashMapFromArray [["ok", false], ["error", "not-found"], ["message", (["panel.msg.noObject"] call EEM_fnc_tr)]];
            };
            private _fsel = [_fo];
            set3DENSelected _fsel;
            private _fp = getPosASL _fo;
            private _foff = [0, -14, 9];
 // No private on a two-operand command.
            private _fc = [0, 0, 0];
            _fc = _fp vectorAdd _foff;
            private _fd = [0, 1, 0];
            _fd = vectorNormalized (_fp vectorDiff _fc);
            private _fup = [0, 0, 1];
            private _fcam = get3DENCamera;
            _fcam setPosASL _fc;
            _fcam setVectorDirAndUp [_fd, _fup];
            diag_log text format ["[EEM] entity.focus: selected and framed %1", _fe];
            _res = createHashMapFromArray [["ok", true], ["data", createHashMapFromArray [["entityId", _fe]]]];
        };
        case "connect": {
            [] call EEM_fnc_menuConnect;
            _res = _ok;
        };
        case "reconnect": {
            [] call EEM_fnc_menuReconnect;
            _res = _ok;
        };
        // Back into the session this game was in, with the state the server holds: the "resume"
        // action of the panel (same function as the dock's Connect / the main menu's Rejoin).
        case "rejoin": {
            ["panel"] call EEM_fnc_rejoinLast;
            _res = _ok;
        };
        case "disconnect": {
            [] call EEM_fnc_menuDisconnect;
            missionNamespace setVariable ["EEM_sessionId", ""];
            _res = _ok;
        };
        // View actions, answered by EEM_fnc_panelAct. A non-HashMap argument becomes
        // an empty one, which the act function refuses.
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
        // Panel-only actions, handled here.
        case "camera.goto": {
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_panelGoto;
        };
        case "console.open": {
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_actConsoleOpen;
        };
        case "server.set": {
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_actServerSet;
        };
        case "prefs.set": {
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_actPrefsSet;
        };
        case "server.local": {
            _res = [_args param [0, createHashMap, [createHashMap]]] call EEM_fnc_localServer;
        };
        case "verify": {
            if (!is3DEN) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "needs-eden"], ["message", (["panel.msg.needsEden"] call EEM_fnc_tr)]];
            };
            [] call EEM_fnc_menuVerify;
            _res = _ok;
        };
        // Undo / redo of my own changes. menuUndo / menuRedo report their own outcome,
        // so the answer is a plain ok.
        case "undo": {
            if (!is3DEN) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "needs-eden"], ["message", (["panel.msg.needsEden"] call EEM_fnc_tr)]];
            };
            [] call EEM_fnc_menuUndo;
            _res = _ok;
        };
        case "redo": {
            if (!is3DEN) exitWith {
                _res = createHashMapFromArray [["ok", false], ["error", "needs-eden"], ["message", (["panel.msg.needsEden"] call EEM_fnc_tr)]];
            };
            [] call EEM_fnc_menuRedo;
            _res = _ok;
        };
        case "copyInfo": {
            [] call EEM_fnc_menuCopyInfo;
            _res = _ok;
        };
        case "copy": {
            private _tx = _args param [0, "", [""]];
            // Second argument: the page saw a trusted user click. No gesture, no clipboard write.
            private _gesture = _args param [1, false, [true]];
            // The missing-content list is the one long text the page may copy; it has a fixed prefix.
            private _isList = false;
            if (((_tx select [0, 19]) == "EEM missing content")) then { _isList = true; };
            private _cap = 300;
            if (_isList) then { _cap = 2000; };
            if ((count _tx) > _cap) then { _tx = _tx select [0, _cap]; };
            if (!(_gesture isEqualTo true)) exitWith {
                diag_log "[EEM] panelCall: copy refused, no user gesture";
                _res = createHashMapFromArray [["ok", false], ["error", "no-gesture"]];
            };
            // Only text the panel itself shows may be copied: an https URL, the repository,
            // the server start command, the server address, the missing-content list,
            // and the invite (join code of the session I created, or the session id).
            private _shownUrl = missionNamespace getVariable ["EEM_menuUrl", ""];
            private _mySid = missionNamespace getVariable ["EEM_sessionId", ""];
            private _joinCode = missionNamespace getVariable ["EEM_joinCode", ""];
            if !((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _mySid) then { _joinCode = ""; };
            if (((_tx select [0, 8]) == "https://") || {_tx == "github.com/FreeProject089/EdenEditorMultiplayer"} || {_tx == "node server/src/index.ts"} || {(_shownUrl != "") && {_tx == _shownUrl}} || {_isList} || {(_joinCode != "") && {_tx == _joinCode}} || {(_mySid != "") && {_tx == _mySid}}) then { copyToClipboard _tx; };
            _res = _ok;
        };
        default {
            diag_log text format ["[EEM] panelCall: unknown method %1", _name];
        };
    };
    _res
