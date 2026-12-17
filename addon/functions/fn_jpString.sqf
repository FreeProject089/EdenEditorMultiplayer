    // JSON parser: a string whose opening quote is already consumed  ->  decoded text, or nil
    // at end of input or on a bad \u escape. An unknown escape is dropped, not refused.
    // A for loop, not while: the parse runs unscheduled (fn_jsonParse isNil) and the engine stops
    // an unscheduled while after 10000 rounds without a word, so every string longer than that
    // (a compatibility bridge chunk is 18000 characters) came back cut and the whole message
    // failed to decode (two-PC run of 2026-12-14: "reassembled message did not decode" in a loop).
    // Fast path: the plain run up to the next quote or backslash is found by the engine (find on
    // a window of the array) and copied in one append, so a long string costs a few dozen SQF
    // rounds, not one per character. The window grows while it finds nothing and starts small
    // again after an escape (a frame that carries JSON inside a string is full of \").
    // The cursor is read once and written back once.
    private _a = missionNamespace getVariable "EEM_jp";
    private _p = missionNamespace getVariable "EEM_jpPos";
    private _n = count _a;
    private _out = [];
    private _done = false;
    private _fail = false;
    private _e = 0;
    private _cp = 0;
    private _w = [];
    private _q = -1;
    private _b = -1;
    private _win = 64;
    for "_k" from 0 to _n do {
        if (_p >= _n) exitWith { _fail = true; };
        _w = _a select [_p, _win];
        _q = _w find 34;
        _b = _w find 92;
        if ((_b < 0) || {(_q >= 0) && {_q < _b}}) then {
            if (_q >= 0) then {
                _out append (_w select [0, _q]);
                _p = _p + _q + 1;
                _done = true;
            } else {
                _out append _w;
                _p = _p + (count _w);
                _win = (_win * 2) min 8192;
            };
        } else {
            _out append (_w select [0, _b]);
            _p = _p + _b + 1;
            _win = 64;
            if (_p >= _n) then {
                _fail = true;
            } else {
                _e = _a select _p;
                _p = _p + 1;
                if (_e == 34) then { _out pushBack 34; };
                if (_e == 92) then { _out pushBack 92; };
                if (_e == 110) then { _out pushBack 10; };
                if (_e == 116) then { _out pushBack 9; };
                if (_e == 114) then { _out pushBack 13; };
                if (_e == 98) then { _out pushBack 8; };
                if (_e == 102) then { _out pushBack 12; };
                if (_e == 47) then { _out pushBack 47; };
                if (_e == 117) then {
                    if ((_p + 4) > _n) then {
                        _fail = true;
                    } else {
                        _cp = [toString (_a select [_p, 4])] call EEM_fnc_jpHexVal;
                        _p = _p + 4;
                        if (isNil "_cp") then { _fail = true; } else { _out pushBack _cp; };
                    };
                };
            };
        };
        if (_done || {_fail}) exitWith { _done };
    };
    missionNamespace setVariable ["EEM_jpPos", _p];
    if (_fail || {!_done}) then { nil } else { toString _out }
