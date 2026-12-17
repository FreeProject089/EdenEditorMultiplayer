    // Write one extension attribute received from the network.
    //   [entity, kind, key, value] call EEM_fnc_extWrite  ->  bool (true = written)
    // key may carry the "x." wire prefix. Refused (and logged) when the name is not in
    // the kind's spec, the value fails fn_extValid, or it is code while EEM_allowInit
    // is off. set3DENAttribute is what the Attributes dialog itself calls.
    params ["_ent", "_kind", "_key", "_val"];
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        ["warn", "apply", "ext attribute skipped", ["attr", _key, "why", "entity not live"]] call EEM_fnc_log;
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
        ["warn", "apply", "ext attribute refused", ["kind", _kind, "attr", _key, "why", "not in the spec"]] call EEM_fnc_log;
        false
    };
    if (!([_val, _isCode] call EEM_fnc_extValid)) exitWith {
        ["warn", "apply", "ext attribute refused", ["kind", _kind, "attr", _key, "why", "value not bounded/typed"]] call EEM_fnc_log;
        false
    };
    if (_isCode && {!(missionNamespace getVariable ["EEM_allowInit", false])}) exitWith {
        ["warn", "apply", "ext attribute refused", ["kind", _kind, "attr", _key, "why", "code while EEM_allowInit is off"]] call EEM_fnc_log;
        false
    };
    if ((_kind == "Group") && {(_val isEqualType "")} && {(_val == "")}) exitWith {
        ["info", "apply", "ext attribute skipped", ["kind", "Group", "attr", _key, "why", "empty value"]] call EEM_fnc_log;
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
    // A callsign that does not take is otherwise silent (seen in the 0.6.0 run, AT80b):
    // another group of the same side probably holds it already.
    if ((_kind == "Group") && {(_name == "groupID")} && {!((groupId _ent) isEqualTo _val)}) then {
        ["warn", "apply", "callsign not taken", ["want", _val, "reads", groupId _ent, "side", side _ent, "why", "another group of the side may hold it"]] call EEM_fnc_log;
    };
    if (missionNamespace getVariable ["EEM_debug", false]) then {
        diag_log text format ["[EEM] extWrite kind=%1 %2=%3", _kind, _name, _val];
    };
    true
