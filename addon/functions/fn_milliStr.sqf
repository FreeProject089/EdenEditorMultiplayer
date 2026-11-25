    // Numbers -> comma-joined integer thousandths ("" when any element is not a number).
    //   [[1.5, 2]] call EEM_fnc_milliStr  ->  "1500,2000"
    // Read off the 3-decimal wire text (EEM_fnc_fixed3) with the dot dropped, never x * 1000:
    // SQF numbers are float32, so that product is not exact past 16 km, and `str` wrote
    // 1.23457e+007 for it. The server rounds the same wire text * 1000 and gets this integer.
    params ["_arr"];
    if (!(_arr isEqualType [])) exitWith { "" };
    private _parts = [];
    private _ok = true;
    private _s = "";
    private _neg = false;
    private _i = 0;
    {
        if (!(_x isEqualType 0)) then { _ok = false; };
        if (_ok) then { if (!(finite _x)) then { _ok = false; }; };
        if (_ok) then {
            _s = [_x] call EEM_fnc_fixed3;
            _neg = (_s select [0, 1]) == "-";
            _s = (_s splitString "-.") joinString "";
            _i = 0;
            while { (_i < ((count _s) - 1)) && {(_s select [_i, 1]) == "0"} } do { _i = _i + 1; };
            _s = _s select [_i];
            if (_neg && {_s != "0"}) then { _s = "-" + _s; };
            _parts pushBack _s;
        };
    } forEach _arr;
    if (!_ok) exitWith { "" };
    (_parts joinString ",")
