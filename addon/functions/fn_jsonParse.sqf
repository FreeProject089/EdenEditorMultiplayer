    // Parse a JSON string; nil when it is not exactly one valid JSON value.
    //   [string] call EEM_fnc_jsonParse  ->  value | nil
    params ["_s"];
    if (!(_s isEqualType "")) exitWith { nil };
    if (_s == "") exitWith { nil };
    // The parser cursor lives in missionNamespace globals (EEM_jp, EEM_jpPos, EEM_jpFail).
    // A scheduled caller could be suspended mid-parse while the per-frame poll parses
    // another frame with the same globals. isNil {} runs unscheduled, so the parse is atomic.
    private _out = [];
    isNil {
        missionNamespace setVariable ["EEM_jp", toArray _s];
        missionNamespace setVariable ["EEM_jpPos", 0];
        // Set by jpObject/jpArray on malformed input: once it has consumed input, a
        // failed nested value is otherwise indistinguishable from JSON null.
        missionNamespace setVariable ["EEM_jpFail", false];
        private _v = [0] call EEM_fnc_jpValue;
        // Anything after the value (two glued frames, garbage after a truncation)
        // rejects the input rather than returning the first half.
        private _tail = call EEM_fnc_jpPeek;
        private _bad = (_tail != -1) || {missionNamespace getVariable ["EEM_jpFail", false]};
        if ((!_bad) && {!isNil "_v"}) then { _out pushBack _v; };
    };
    if ((count _out) == 0) exitWith { nil };
    _out select 0
