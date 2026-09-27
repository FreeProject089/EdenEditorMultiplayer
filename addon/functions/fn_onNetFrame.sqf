    params ["_raw"];
    missionNamespace setVariable ["EEM_lastFrame", _raw];
    // Extension poll payload: JSON array of message objects.
    private _msgs = [_raw] call EEM_fnc_jsonParse;
    if (isNil "_msgs" || {!(_msgs isEqualType [])}) exitWith {
        // Truncate: payloads can be thousands of chars and the RPT is the only
        // evidence available for a transport bug.
        private _head = _raw;
        if (_head isEqualType "") then { if ((count _head) > 120) then { _head = (_head select [0, 120]) + "..."; }; };
        diag_log text format ["[EEM] net: poll payload did not decode as array (len=%1) head=%2", count _raw, _head];
    };
    {
        [_x] call EEM_fnc_dispatchMsg;
    } forEach _msgs;
