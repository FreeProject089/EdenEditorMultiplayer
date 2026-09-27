    params ["_raw"];
    missionNamespace setVariable ["EEM_lastFrame", _raw];
    // Extension poll payload: JSON array of message objects.
    private _msgs = [_raw] call EEM_fnc_jsonParse;
    if (isNil "_msgs" || {!(_msgs isEqualType [])}) exitWith {
        diag_log "[EEM] net: poll payload did not decode as array";
    };
    {
        [_x] call EEM_fnc_dispatchMsg;
    } forEach _msgs;
