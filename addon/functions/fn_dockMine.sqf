    // "Work on my own copy": creates (or reuses, if not yet merged) a branch named after the
    // user and switches to it. EEM_dockFrom remembers the origin branch for the later merge.
    //   [] call EEM_fnc_dockMine  ->  true when the create/switch flow started
    if (!is3DEN) exitWith { false };
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    private _base = "";
    // The server takes ASCII letters, digits, dot, dash and underscore (fn_actValidName). Spaces
    // become dashes and everything else is dropped, accents included: a player called Andre with
    // an accent gets a branch called Andr. Sorry, Andre. With the cap at 28, the me- prefix (3)
    // and a -N suffix still fit the server's 40.
    {
        private _okc = ((_x >= 48) && {_x <= 57}) || {(_x >= 65) && {_x <= 90}} || {(_x >= 97) && {_x <= 122}} || {_x == 46} || {_x == 45} || {_x == 95};
        if (_x == 32) then { _base = _base + "-"; };
        if (_okc) then { _base = _base + (toString [_x]); };
    } forEach (toArray (call EEM_fnc_myName));
    if ((count _base) > 28) then { _base = _base select [0, 28]; };
    if (_base == "") then { _base = "me"; };
    if !([_base] call EEM_fnc_actValidName) then { _base = "me-" + _base; };
    if (_cur == _base) exitWith {
        [(["mine.already"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        false
    };
    private _rows = missionNamespace getVariable ["EEM_branches", []];
    private _name = _base;
    private _exists = false;
    private _merged = false;
    private _n = 1;
    private _again = true;
    while { _again } do {
        _exists = false;
        _merged = false;
        {
            if ((_x select 0) isEqualTo _name) then {
                _exists = true;
                _merged = (_x select 3) isEqualTo true;
            };
        } forEach _rows;
        _again = false;
        if (_exists && {_merged}) then {
            _n = _n + 1;
            _name = format ["%1-%2", _base, _n];
            _again = true;
        };
    };
    missionNamespace setVariable ["EEM_dockFrom", _cur];
    missionNamespace setVariable ["EEM_dockMine", _name];
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    [_name, _cur, _exists] spawn {
        params ["_nm", "_from", "_have"];
        private _t0 = diag_tickTime;
        private _r = createHashMap;
        private _msg = "";
        private _seen = false;
        private _failed = false;
        if (!_have) then {
            _msg = ["mine.creating", _nm] call EEM_fnc_tr;
            [_msg] call EEM_fnc_dockNote;
            _r = [createHashMapFromArray [["name", _nm]]] call EEM_fnc_actBranchCreate;
            // exitWith here would only leave this block and the switch below would still run.
            _failed = !((_r getOrDefault ["ok", false]) isEqualTo true);
        };
        if (_failed) exitWith {
            diag_log text format ["[EEM] dockMine: branch.create %1 refused (%2), no switch", _nm, _r getOrDefault ["error", "?"]];
            [(_r getOrDefault ["message", (["dock.mine.createFailed"] call EEM_fnc_tr)]), 2] call EEM_fnc_dockNote;
        };
        if (!_have) then {
            uiSleep 1;
            ["branch.list", ""] call EEM_fnc_sendCtrl;
            waitUntil {
                uiSleep 0.25;
                _seen = false;
                { if ((_x select 0) isEqualTo _nm) then { _seen = true; }; } forEach (missionNamespace getVariable ["EEM_branches", []]);
                _seen || {diag_tickTime - _t0 > 10}
            };
        };
        _msg = ["mine.switching", _nm] call EEM_fnc_tr;
        [_msg] call EEM_fnc_dockNote;
        _r = [createHashMapFromArray [["name", _nm]]] call EEM_fnc_actBranchSwitch;
        if !(_r getOrDefault ["ok", false]) exitWith {
            [(_r getOrDefault ["message", (["dock.mine.switchFailed"] call EEM_fnc_tr)]), 2] call EEM_fnc_dockNote;
        };
        waitUntil {
            uiSleep 0.25;
            ((missionNamespace getVariable ["EEM_branch", "main"]) isEqualTo _nm) || {diag_tickTime - _t0 > 20}
        };
        if ((missionNamespace getVariable ["EEM_branch", "main"]) isEqualTo _nm) then {
            _msg = ["mine.done", _nm, _from] call EEM_fnc_tr;
            [_msg] call EEM_fnc_dockNote;
        } else {
            _msg = ["mine.noConfirm", _nm] call EEM_fnc_tr;
            [_msg, 1] call EEM_fnc_dockNote;
        };
        [] call EEM_fnc_dockRefresh;
    };
    diag_log text format ["[EEM] dockMine: copy %1 (from %2, exists=%3)", _name, _cur, _exists];
    true
