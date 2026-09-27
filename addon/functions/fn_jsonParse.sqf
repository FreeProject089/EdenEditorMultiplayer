    params ["_s"];
    if (!(_s isEqualType "")) exitWith { nil };
    if (_s == "") exitWith { nil };
    missionNamespace setVariable ["EEM_jp", toArray _s];
    missionNamespace setVariable ["EEM_jpPos", 0];
    private _v = [0] call EEM_fnc_jpValue;
    _v
