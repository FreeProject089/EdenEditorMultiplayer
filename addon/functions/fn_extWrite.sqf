    // Write one extension attribute received from the network.
    //   [entity, kind, key, value] call EEM_fnc_extWrite  ->  bool (true = written)
    // key may carry the "x." wire prefix. Refused, loudly, when the name is not in
    // the kind's spec, the value is not bounded/typed (fn_extValid), or it is code
    // while EEM_allowInit is off. Written with set3DENAttribute, the call the
    // Attributes dialog itself makes (its Cfg3DEN expression then applies it).
    params ["_ent", "_kind", "_key", "_val"];
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] extWrite SKIP key=%1 (entity not live)", _key];
        false
    };
    private _name = _key;
    if ((_key select [0, 2]) == "x.") then { _name = _key select [2]; };
    private _isCode = false;
    private _known = false;
    {
        if ((_x select 0) == _name) then { _known = true; _isCode = _x select 1; };
    } forEach ([_kind] call EEM_fnc_extSpec);
    if (!_known) exitWith {
        diag_log text format ["[EEM] extWrite REFUSED kind=%1 key=%2 (not in the spec)", _kind, _key];
        false
    };
    if (!([_val, _isCode] call EEM_fnc_extValid)) exitWith {
        diag_log text format ["[EEM] extWrite REFUSED kind=%1 key=%2 (value not bounded/typed)", _kind, _key];
        false
    };
    if (_isCode && {!(missionNamespace getVariable ["EEM_allowInit", false])}) exitWith {
        diag_log text format ["[EEM] extWrite REFUSED kind=%1 key=%2 (code while EEM_allowInit is off)", _kind, _key];
        false
    };
    if ((_kind == "Group") && {(_val isEqualType "")} && {(_val == "")}) exitWith {
        diag_log text format ["[EEM] extWrite SKIP group key=%1 (empty value)", _key];
        false
    };
    // The leader is the uuid of a unit, not an Eden attribute (fn_groupLeader).
    if ((_kind == "Group") && {(_name == "leader")}) exitWith {
        [_ent, _val] call EEM_fnc_groupLeader
    };
    // The seat of a unit is not an Eden attribute either (fn_crewApply).
    if ((_kind == "Object") && {(_name == "crew")}) exitWith {
        [_ent, _val] call EEM_fnc_crewApply
    };
    _ent set3DENAttribute [_name, _val];
    if (missionNamespace getVariable ["EEM_debug", false]) then {
        diag_log text format ["[EEM] extWrite kind=%1 %2=%3", _kind, _name, _val];
    };
    true
