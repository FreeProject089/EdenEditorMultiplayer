    params ["_idc"];
    if !(_idc isEqualType 0) exitWith {
        diag_log "[EEM] colorPick: idc is not a number";
    };

    // idc 400 + hue*5 + tone, so the grid position is recoverable with plain
    // arithmetic and no lookup table. A version keyed on 90..97 cannot grow: the
    // eight swatches it described were a fixed palette, and picking needed one.
    if ((_idc < 400) || {_idc > 439}) exitWith {
        diag_log text format ["[EEM] colorPick: idc %1 is not a picker cell", _idc];
    };
    private _cell = _idc - 400;
    private _hue = floor (_cell / 5);
    private _tone = _cell - (_hue * 5);

    // The 40 values, recomputed rather than tabulated: a table of 40 literals in
    // a CfgFunction is 40 things to keep in step with tokens.picker, the CSS and
    // the server, and the one time this repo listed colours by hand they drifted
    // silently. This is the same maths gen_theme.cjs runs, in the same order, so
    // cell N here is --pick-N there and PEER_PALETTE[N] on the server.
    // tools/theme.test.mjs checks the token side of that agreement.
    private _hues = [8, 53, 98, 143, 188, 233, 278, 323];
    private _tones = [0.16, 0.32, 0.48, 0.64, 0.80];
    private _deg = _hues select _hue;
    private _v = _tones select _tone;
    private _s = 0.72;
    private _hp = ((_deg mod 360) / 60);
    private _f = (_hp - (floor _hp)) * 6;
    private _c = _v * _s;
    private _x = _c * (1 - abs ((_f mod 2) - 1));
    private _i = floor _hp;
    private _rgb = [[_c, _x, 0], [_x, _c, 0], [0, _c, _x], [0, _x, _c], [_x, 0, _c], [_c, 0, _x]] select _i;
    private _m = _v - _c;
    private _color = [(_rgb select 0) + _m, (_rgb select 1) + _m, (_rgb select 2) + _m];

    missionNamespace setVariable ["EEM_myColor", _color];
    missionNamespace setVariable ["EEM_myColorIndex", _cell];

    // The hex readout is what makes a picker usable: a user who has a colour in
    // mind can compare it, and a bug report can name it. Built here rather than
    // by a shared helper because fn_menuShowYou needs it too and a second
    // implementation is a second thing to keep right.
    private _hex = "";
    for "_i" from 0 to 2 do {
        private _n = round ((_color select _i) * 255);
        private _d = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "A", "B", "C", "D", "E", "F"];
        private _v1 = floor (_n / 16);
        private _v2 = _n - (_v1 * 16);
        _hex = _hex + (_d select _v1) + (_d select _v2);
    };

    private _d2 = findDisplay 313831;
    if (isNull _d2) exitWith {
        diag_log text format ["[EEM] colour cell %1 chosen: #%2", _cell, _hex];
    };

    // Mark the chosen cell. ctrlSetTextColor is the only signal a button offers
    // that does not cover the colour itself, and a picker that does not show what
    // is selected is a guess.
    for "_i" from 0 to 39 do {
        private _c2 = _d2 displayCtrl (400 + _i);
        if (!isNull _c2) then {
            if (_i == _cell) then {
                _c2 ctrlSetTextColor [0.949, 0.957, 0.961, 1];
            } else {
                _c2 ctrlSetTextColor [0.055, 0.063, 0.071, 1];
            };
        };
    };

    private _readout = _d2 displayCtrl 89;
    if (!isNull _readout) then { _readout ctrlSetText ("#" + _hex); };
    private _state = _d2 displayCtrl 86;
    if (!isNull _state) then { _state ctrlSetText (["you.colourState", _cell + 1, 40] call EEM_fnc_tr); };

    // Push it out immediately: the next presence frame carries the new colour, so
    // the change is visible without waiting for a rejoin.
    [] call EEM_fnc_presenceTick;
    diag_log text format ["[EEM] colour cell %1 (hue %2 tone %3) chosen: #%4", _cell, _deg, _v, _hex];
