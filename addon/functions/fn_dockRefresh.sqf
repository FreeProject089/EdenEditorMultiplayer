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
    _t = format ["Server: %1  Session: %2  You: %3  Branch: %4", missionNamespace getVariable ["EEM_menuUrl", "-"], _sid, call EEM_fnc_myName, _cur];
    if (_sid == "") then { _t = format ["Server: %1  Not in a session. You: %2", missionNamespace getVariable ["EEM_menuUrl", "-"], call EEM_fnc_myName]; };
    _c = [313880] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _c = [313881] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable (!_on); };
    _c = [313882] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _on; };

    // quick row: a copy and a merge only make sense in a session
    _c = [313860] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable (_sid != ""); };
    _c = [313861] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable ((_sid != "") && {_cur != "main"}); };

    // branch page header and the buttons that depend on it
    _t = format ["You are on branch: %1    (came from: %2)", _cur, _from];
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
    if (missionNamespace getVariable ["EEM_showPeers", true]) then { _t = "[X] Show the other users (names, cameras, selections)"; };
    _c = [313912] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "[ ] Show others only while they edit";
    if (missionNamespace getVariable ["EEM_presenceActiveOnly", false]) then { _t = "[X] Show others only while they edit"; };
    _c = [313913] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "[ ] Notifications (Alice moved 3 objects)";
    if (missionNamespace getVariable ["EEM_toasts", true]) then { _t = "[X] Notifications (Alice moved 3 objects)"; };
    _c = [313914] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = format ["Panel side: %1 (click to switch)", missionNamespace getVariable ["EEM_dockSide", "left"]];
    _c = [313915] call EEM_fnc_dockCtrl;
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
                private _mk = "   ";
                if (_bn isEqualTo _cur) then { _mk = " * "; };
                private _md = "";
                if ((_x select 3) isEqualTo true) then { _md = "  (merged)"; };
                _t = format ["%1%2   base %3, %4 change(s)%5", _mk, _bn, _x select 1, _x select 2, _md];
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
                _rows pushBack [_t, [], (str (_x select 0)), 0];
            };
        } forEach (missionNamespace getVariable ["EEM_snapshots", []]);
        [313904, _rows] call EEM_fnc_dockLists;
    };
    _k = 0;
    true
