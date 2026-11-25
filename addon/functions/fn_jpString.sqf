    // JSON string; the opening quote is already consumed. Returns the decoded string, or nil on EOF.
    private _out = [];
    private _done = false;
    private _fail = false;
    while { !_done && !_fail } do {
        private _c = call EEM_fnc_jpNext;
        if (isNil "_c") then { _fail = true; };
        if (!_fail) then {
            if (_c == 34) then { _done = true; };
            if (!_done) then {
                if (_c == 92) then {
                    private _e = call EEM_fnc_jpNext;
                    if (isNil "_e") then { _fail = true; };
                    if (!_fail) then {
                        if (_e == 34) then { _out pushBack 34; };
                        if (_e == 92) then { _out pushBack 92; };
                        if (_e == 110) then { _out pushBack 10; };
                        if (_e == 116) then { _out pushBack 9; };
                        if (_e == 114) then { _out pushBack 13; };
                        if (_e == 98) then { _out pushBack 8; };
                        if (_e == 102) then { _out pushBack 12; };
                        if (_e == 47) then { _out pushBack 47; };
                        if (_e == 117) then {
                            private _hex = "";
                            for "_i" from 1 to 4 do {
                                private _h = call EEM_fnc_jpNext;
                                if (isNil "_h") then { _fail = true; } else { _hex = _hex + toString [_h]; };
                            };
                            if (!_fail) then {
                                private _cp = [_hex] call EEM_fnc_jpHexVal;
                                if (isNil "_cp") then { _fail = true; } else { _out pushBack _cp; };
                            };
                        };
                    };
                } else { _out pushBack _c; };
            };
        };
    };
    if (_fail) then { nil } else { toString _out }
