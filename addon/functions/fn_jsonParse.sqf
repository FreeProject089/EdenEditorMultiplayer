    params ["_s"];
    if (!(_s isEqualType "")) exitWith { nil };
    if (_s == "") exitWith { nil };
    // The parser keeps its cursor in missionNamespace (EEM_jp, EEM_jpPos,
    // EEM_jpFail). A scheduled caller (the autotest, intentApply, a spawn) can
    // be suspended mid-parse while the per-frame poll parses a network frame
    // with the same globals, and the resumed parse then reads the other
    // string. Measured 2026-10-06: AT40b's hostile intent "did not parse" once
    // the poll got busier. isNil {} runs its block unscheduled, so the whole
    // parse is atomic whoever calls it.
    private _out = [];
    isNil {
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
        private _bad = (_tail != -1) || {missionNamespace getVariable ["EEM_jpFail", false]};
        if ((!_bad) && {!isNil "_v"}) then { _out pushBack _v; };
    };
    if ((count _out) == 0) exitWith { nil };
    _out select 0
