    // A colour as hex text.
    //   [color] call EEM_fnc_colorToHex  ->  "#rrggbb", or "#rrggbbaa" when alpha < 1
    // color is [r,g,b] or [r,g,b,a] in 0..1. Any input EEM_fnc_colorParse accepts is accepted here (a hex string comes
    // back normalised to lower case), so callers do not branch on the stored form.
    params [["_v", []]];
    private _c = [_v] call EEM_fnc_colorParse;
    private _digits = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "a", "b", "c", "d", "e", "f"];
    private _hex = "#";
    private _count = 3;
    if ((_c select 3) < 0.999) then { _count = 4; };
    for "_i" from 0 to (_count - 1) do {
        private _n = round ((_c select _i) * 255);
        private _hi = floor (_n / 16);
        private _lo = _n - (_hi * 16);
        _hex = _hex + (_digits select _hi) + (_digits select _lo);
    };
    _hex
