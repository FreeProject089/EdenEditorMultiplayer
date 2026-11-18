    // Repaint the dock from the addon state: LED and status word, session text, the labels of
    // the toggles, and the list of the page that is showing.   [] call EEM_fnc_dockRefresh
    //
    // Called twice a second by the loop of fn_dockInit and after every action. It returns at
    // once when the dock is hidden, and each list is rewritten only when its content changed.
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { false };
    if (!(ctrlShown _g)) exitWith { false };
    private _on = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    private _wsUp = (missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo true;
    private _sid = call EEM_fnc_actSid;
    private _joined = (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true;
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    private _from = missionNamespace getVariable ["EEM_dockFrom", "main"];
    private _tab = missionNamespace getVariable ["EEM_dockTab", 0];
    private _cache = missionNamespace getVariable ["EEM_presenceCache", []];
    private _me = missionNamespace getVariable ["EEM_clientId", ""];
    private _word = "OFFLINE";
    private _led = [0.4, 0.4, 0.4, 1];
    private _c = controlNull;
    private _t = "";
    private _rows = [];
    private _col = [];
    private _k = 0;
    private _nl = "";
    _nl = toString [10];

    if (_on) then {
        _word = "CONNECTED";
        _led = [0.9, 0.75, 0.2, 1];
    };
    if (_on && {!_wsUp}) then {
        _word = "SERVER DOWN";
        _led = [0.85, 0.3, 0.25, 1];
    };
    if (_on && {_wsUp} && {_sid != ""}) then {
        _word = "IN SESSION";
        _led = [0.45, 0.75, 0.3, 1];
    };
    _c = [313853] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetBackgroundColor _led; };
    _c = [313854] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _word; };

    // who is here: the presence frame lists everybody, me included
    private _others = 0;
    {
        if (_x isEqualType createHashMap) then {
            if (!((_x getOrDefault ["clientId", ""]) isEqualTo _me)) then { _others = _others + 1; };
        };
    } forEach _cache;
    _t = format ["%1 here", _others + 1];
    if (_sid == "") then { _t = ""; };
    _c = [313855] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };

    // session page
    // compact info block, one fact per line
    _t = format ["Server: %1%5Session: %2   Branch: %4%5You: %3", missionNamespace getVariable ["EEM_menuUrl", "-"], _sid, call EEM_fnc_myName, _cur, _nl];
    if (_sid == "") then { _t = format ["Server: %1%3Not in a session%3You: %2", missionNamespace getVariable ["EEM_menuUrl", "-"], call EEM_fnc_myName, _nl]; };
    _c = [313880] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    // 0.4.9: not in a session but this game process knows the last one: Connect becomes
    // "Rejoin <title>" and stays clickable even while the socket is up (listen mode used to
    // disable it, and the only way back was Disconnect + Connect, which lost the session).
    private _ls = [] call EEM_fnc_lastSession;
    private _canRejoin = (!_joined) && {((_ls getOrDefault ["from", ""]) in ["eden", "process"])};
    private _lt = "";
    _lt = _ls getOrDefault ["title", ""];
    if (_lt == "") then { _lt = _ls getOrDefault ["sid", ""]; };
    // The button keeps a short fixed word (dock_geometry width); the session name is in the
    // info block above it, which wraps.
    _t = ["dock.connect"] call EEM_fnc_tr;
    if (_canRejoin) then { _t = ["dock.rejoin"] call EEM_fnc_tr; };
    _c = [313881] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    if (!isNull _c) then { _c ctrlEnable ((!_on) || _canRejoin); };
    if (_canRejoin && {(_sid == "")}) then {
        _t = format [(["dock.lastSession"] call EEM_fnc_tr), missionNamespace getVariable ["EEM_menuUrl", "-"], _lt, _nl];
        _c = [313880] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText _t; };
    };
    _c = [313882] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _on; };

    // quick row: a copy and a merge only make sense in a session
    _c = [313860] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable (_sid != ""); };
    _c = [313861] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable ((_sid != "") && {_cur != "main"}); };

    // branch page header and the buttons that depend on it
    private _snaps = missionNamespace getVariable ["EEM_snapshots", []];
    private _nv = count _snaps;
    _t = format ["Copy: %1 (from %2)   Versions: %3", _cur, _from, _nv];
    _c = [313893] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    private _pend = missionNamespace getVariable ["EEM_dockPending", []];
    private _hasPend = ((count _pend) == 2);
    _c = [313896] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _hasPend; };
    _c = [313897] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _hasPend; };
    _t = uiNamespace getVariable ["EEM_dockMergeText", ""];
    if (_t == "") then { _t = "Work on my own copy: edit freely, main is untouched. Merge my copy back when done: conflicts are listed and nothing is overwritten unless you choose who wins."; };
    _c = [313903] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };

    // settings labels: the state is in the label, so a click is never ambiguous
    _t = "[ ] Show the other users";
    if (missionNamespace getVariable ["EEM_showPeers", true]) then { _t = "[X] Show the other users"; };
    _c = [313912] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "[ ] Show others only while they edit";
    if (missionNamespace getVariable ["EEM_presenceActiveOnly", false]) then { _t = "[X] Show others only while they edit"; };
    _c = [313913] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "[ ] Notifications";
    if (missionNamespace getVariable ["EEM_toasts", true]) then { _t = "[X] Notifications"; };
    _c = [313914] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _k = profileNamespace getVariable ["EEM_autoSaveMin", 0];
    _t = "Auto-save: off";
    if (_k isEqualTo 5) then { _t = "Auto-save: 5 min"; };
    if (_k isEqualTo 10) then { _t = "Auto-save: 10 min"; };
    if (_k isEqualTo 30) then { _t = "Auto-save: 30 min"; };
    _c = [313908] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = format ["Side: %1", missionNamespace getVariable ["EEM_dockSide", "left"]];
    _c = [313915] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "[ ] Map members";
    if (missionNamespace getVariable ["EEM_mapMembers", true]) then { _t = "[X] Map members"; };
    _c = [313976] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "[ ] Ping sound";
    if (missionNamespace getVariable ["EEM_pingSound", true]) then { _t = "[X] Ping sound"; };
    _c = [313977] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "[ ] Eden at start";
    if ((profileNamespace getVariable ["EEM_openEdenAtStart", false]) isEqualTo true) then { _t = "[X] Eden at start"; };
    _c = [313968] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };

    // D1: "Not synced: different map" banner, and the two ways out
    private _det = (missionNamespace getVariable ["EEM_detached", false]) isEqualTo true;
    private _ref = missionNamespace getVariable ["EEM_worldRefusal", createHashMap];
    private _hasRef = false;
    if (_ref isEqualType createHashMap) then { _hasRef = (count _ref) > 0; };
    private _wl = "";
    if (_hasRef) then { _wl = _ref getOrDefault ["world", ""]; };
    if (_det) then { _wl = missionNamespace getVariable ["EEM_detachedWorld", ""]; };
    private _showSw = _det || _hasRef;
    _c = [313964] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlShow _det; };
    _c = [313965] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlShow _det; };
    _t = format ["Switch to %1", _wl];
    if ((count _t) > 15) then { _t = "Switch map"; };
    _c = [313966] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlShow _showSw; };
    if (!isNull _c) then { _c ctrlSetText _t; };
    _c = [313967] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlShow _hasRef; };
    // Mission files (0.4.8): one line on the row the D1 buttons use only while they show.
    _t = [] call EEM_fnc_mfileDockLine;
    _c = [313978] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlShow ((!_showSw) && {_t != ""}); };
    if (!isNull _c) then { _c ctrlSetText _t; };

    // the list of the page that is showing
    if (_tab == 0) then {
        _rows = missionNamespace getVariable ["EEM_dockLobbies", []];
        [313887, _rows] call EEM_fnc_dockLists;
    };
    if (_tab == 1) then {
        _rows = [];
        _col = [missionNamespace getVariable ["EEM_myColor", []]] call EEM_fnc_colorParse;
        if ((count _col) != 4) then { _col = []; };
        _t = format ["%1 (you)  [%2]", call EEM_fnc_myName, _cur];
        _rows pushBack [_t, _col, _me, 0];
        private _elsewhere = 0;
        {
            if (_x isEqualType createHashMap) then {
                private _cid = _x getOrDefault ["clientId", ""];
                if ((_cid isEqualType "") && {_cid != ""} && {_cid != _me}) then {
                    private _nm = _x getOrDefault ["name", _cid];
                    private _br = _x getOrDefault ["branch", "main"];
                    private _ed = _x getOrDefault ["editing", ""];
                    private _tag = "";
                    if ((_ed isEqualType "") && {_ed != ""}) then { _tag = "  editing"; };
                    if !(_br isEqualTo _cur) then { _elsewhere = _elsewhere + 1; };
                    _col = [_x getOrDefault ["color", []]] call EEM_fnc_colorParse;
                    if ((count _col) != 4) then { _col = []; };
                    _t = format ["%1  [%2]%3", _nm, _br, _tag];
                    _rows pushBack [_t, _col, _cid, 0];
                };
            };
        } forEach _cache;
        [313890, _rows] call EEM_fnc_dockLists;
        _t = format ["%1 here, %2 on another branch", count _rows, _elsewhere];
        _c = [313892] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText _t; };
    };
    if (_tab == 2) then {
        _rows = [];
        {
            if (_x isEqualType []) then {
                private _bn = _x select 0;
                private _bc = _x select 2;
                private _mk = "   ";
                if (_bn isEqualTo _cur) then { _mk = " * "; };
                private _md = "";
                if ((_x select 3) isEqualTo true) then { _md = " (merged)"; };
                // who is on this copy (the presence frame lists everybody, me included)
                private _who = "";
                {
                    if (_x isEqualType createHashMap) then {
                        if ((_x getOrDefault ["branch", "main"]) isEqualTo _bn) then { _who = _who + " " + (_x getOrDefault ["name", ""]); };
                    };
                } forEach _cache;
                if (_who != "") then { _who = "  -" + _who; };
                _t = format ["%1%2 [%3]%4%5", _mk, _bn, _bc, _md, _who];
                _rows pushBack [_t, [], _bn, 0];
            };
        } forEach (missionNamespace getVariable ["EEM_branches", []]);
        [313898, _rows] call EEM_fnc_dockLists;
    };
    if (_tab == 3) then {
        _rows = [];
        {
            if ((_x isEqualType []) && {(count _x) >= 3}) then {
                _t = format ["#%1   %2", _x select 0, _x select 1];
                if ((count _x) >= 5) then {
                    _t = format ["#%1   %2   -   %3   %4", _x select 0, _x select 1, _x select 3, _x select 4];
                };
                _rows pushBack [_t, [], (str (_x select 0)), 0];
            };
        } forEach (missionNamespace getVariable ["EEM_snapshots", []]);
        [313904, _rows] call EEM_fnc_dockLists;
    };
    _k = 0;
    true
