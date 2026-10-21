    // "Work on my own copy": one click.
    //
    // Creates a branch named after the user (or reuses it when it exists and is not merged)
    // and switches to it. Nothing done there reaches main until "Merge my copy back". The
    // branch I came from is remembered (EEM_dockFrom) so the merge knows where to go.
    //
    // It runs on the server's branch API (branch.create, branch.switch). The switch rebuilds
    // the mission from the branch state, which at fork time is the main head: the scene
    // looks the same.
    if (!is3DEN) exitWith { false };
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    private _base = "";
    {
        private _okc = ((_x >= 48) && {_x <= 57}) || {(_x >= 65) && {_x <= 90}} || {(_x >= 97) && {_x <= 122}} || {_x == 46} || {_x == 45} || {_x == 95};
        if (_x == 32) then { _base = _base + "-"; };
        if (_okc) then { _base = _base + (toString [_x]); };
    } forEach (toArray (call EEM_fnc_myName));
    if ((count _base) > 28) then { _base = _base select [0, 28]; };
    if (_base == "") then { _base = "me"; };
    if !([_base] call EEM_fnc_actValidName) then { _base = "me-" + _base; };
    if (_cur == _base) exitWith {
        ["You are already on your own copy. Use Merge when you are done"] call EEM_fnc_dockNote;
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
        if (!_have) then {
            _msg = format ["Creating your copy %1 ...", _nm];
            [_msg] call EEM_fnc_dockNote;
            _r = [createHashMapFromArray [["name", _nm]]] call EEM_fnc_actBranchCreate;
            if !(_r getOrDefault ["ok", false]) exitWith {
                [(_r getOrDefault ["message", "could not create the branch"]), 2] call EEM_fnc_dockNote;
            };
            sleep 1;
            ["branch.list", ""] call EEM_fnc_sendCtrl;
            waitUntil {
                sleep 0.25;
                _seen = false;
                { if ((_x select 0) isEqualTo _nm) then { _seen = true; }; } forEach (missionNamespace getVariable ["EEM_branches", []]);
                _seen || {diag_tickTime - _t0 > 10}
            };
        };
        _msg = format ["Switching to your copy %1 ...", _nm];
        [_msg] call EEM_fnc_dockNote;
        _r = [createHashMapFromArray [["name", _nm]]] call EEM_fnc_actBranchSwitch;
        if !(_r getOrDefault ["ok", false]) exitWith {
            [(_r getOrDefault ["message", "could not switch"]), 2] call EEM_fnc_dockNote;
        };
        waitUntil {
            sleep 0.25;
            ((missionNamespace getVariable ["EEM_branch", "main"]) isEqualTo _nm) || {diag_tickTime - _t0 > 20}
        };
        if ((missionNamespace getVariable ["EEM_branch", "main"]) isEqualTo _nm) then {
            _msg = format ["You are working on your own copy %1. Merge it back into %2 when you are done", _nm, _from];
            [_msg] call EEM_fnc_dockNote;
        } else {
            _msg = format ["The server did not confirm the switch to %1 (see the RPT). Use the Branch page to retry", _nm];
            [_msg, 1] call EEM_fnc_dockNote;
        };
        [] call EEM_fnc_dockRefresh;
    };
    diag_log text format ["[EEM] dockMine: copy %1 (from %2, exists=%3)", _name, _cur, _exists];
    true
