    // lock.state: the whole lock table, sent whenever it changes.
    //
    //   [locks] call EEM_fnc_onLockState
    //
    // locks = [{entityId, clientId, name, color, soft}, ...]. Kept whole in
    // EEM_lockCache (fn_lockSweep reads my own entries), and the locks held by
    // OTHERS are turned into EEM_lockDraw = [[uuid, colour, text], ...] once here,
    // so fn_drawPresence only has to draw: a badge in the owner's colour.
    params ["_locks"];
    missionNamespace setVariable ["EEM_lockCache", _locks];
    private _me = missionNamespace getVariable ["EEM_clientId", ""];
    private _lbl = ["act.locked"] call EEM_fnc_tr;
    private _draw = [];
    private _cid = "";
    private _uuid = "";
    private _nm = "";
    private _col = [];
    if (!(_locks isEqualType [])) exitWith {
        diag_log "[EEM] lock.state: locks is not an array, ignored";
        missionNamespace setVariable ["EEM_lockDraw", []];
    };
    {
        if (_x isEqualType createHashMap) then {
            _cid = _x getOrDefault ["clientId", ""];
            _uuid = _x getOrDefault ["entityId", ""];
            if ((_cid isEqualType "") && {_cid != ""} && {_cid != _me} && {_uuid isEqualType ""} && {_uuid != ""} && {(count _draw) < 32}) then {
                _nm = _x getOrDefault ["name", _cid];
                if (!(_nm isEqualType "")) then { _nm = _cid; };
                if ((count _nm) > 32) then { _nm = _nm select [0, 32]; };
                _col = [_x getOrDefault ["color", []]] call EEM_fnc_colorParse;
                _draw pushBack [_uuid, _col, (_nm + " " + _lbl)];
            };
        };
    } forEach _locks;
    missionNamespace setVariable ["EEM_lockDraw", _draw];
    diag_log text format ["[EEM] lock.state: %1 lock(s), %2 held by others", count _locks, count _draw];
    true
