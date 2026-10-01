    params ["_s"];
    if (!(_s isEqualType "")) exitWith { nil };
    if (_s == "") exitWith { nil };
    missionNamespace setVariable ["EEM_jp", toArray _s];
    missionNamespace setVariable ["EEM_jpPos", 0];
    // Set by jpObject/jpArray on malformed input: a failed nested value is
    // otherwise indistinguishable from JSON null once it has consumed input.
    missionNamespace setVariable ["EEM_jpFail", false];
    private _v = [0] call EEM_fnc_jpValue;
    // Anything but whitespace after the value means the input was not one JSON
    // value (two frames glued together, or garbage after a truncation): reject
    // it rather than hand back the first half as if it were the whole.
    private _tail = call EEM_fnc_jpPeek;
    if (_tail != -1) exitWith { nil };
    if (missionNamespace getVariable ["EEM_jpFail", false]) exitWith { nil };
    _v
