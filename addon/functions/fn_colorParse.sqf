    // Any colour the addon can meet -> [r,g,b,a], each 0..1. NEVER fails.
    //
    //   ["#ff8800"]      -> [1, 0.533, 0, 1]
    //   ["#ff880080"]    -> [1, 0.533, 0, 0.502]
    //   [[0.1,0.2,0.3]]  -> [0.1, 0.2, 0.3, 1]       (legacy array form)
    //
    // K6: the wire and the profile carry '#rrggbb' or '#rrggbbaa'; drawing wants
    // an array. Peers on an older server may still send [r,g,b], so both are read.
    // Anything else (missing, junk, a 5-digit string) yields the fallback cyan, so the
    // draw code never has to invent a colour or test for failure.
    params [["_v", []]];
    private _out = [0.2, 0.8, 1, 1];
    private _digits = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "A", "B", "C", "D", "E", "F"];
    if (_v isEqualType []) then {
        if ((count _v) >= 3) then {
            if ((_v findIf { !(_x isEqualType 0) }) < 0) then {
                private _r = (((_v select 0) max 0) min 1);
                private _g = (((_v select 1) max 0) min 1);
                private _b = (((_v select 2) max 0) min 1);
                private _a = 1;
                if ((count _v) >= 4) then { _a = (((_v select 3) max 0) min 1); };
                _out = [_r, _g, _b, _a];
            };
        };
    };
    if (_v isEqualType "") then {
        private _s = toUpper (trim _v);
        if ((_s find "#") == 0) then { _s = _s select [1, (count _s) - 1]; };
        private _n = count _s;
        private _good = ((_n == 6) || {_n == 8});
        if (_good) then {
            {
                if ((_digits find (_s select [_forEachIndex, 1])) < 0) then { _good = false; };
            } forEach (_s splitString "");
        };
        if (_good) then {
            private _c = [];
            for "_i" from 0 to ((_n / 2) - 1) do {
                private _hi = _digits find (_s select [_i * 2, 1]);
                private _lo = _digits find (_s select [_i * 2 + 1, 1]);
                _c pushBack (((_hi * 16) + _lo) / 255);
            };
            if ((count _c) == 3) then { _c pushBack 1; };
            _out = _c;
        };
    };
    _out
