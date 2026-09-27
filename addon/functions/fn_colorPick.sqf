    params ["_index"];
    if !(_index isEqualType 0) exitWith {
        diag_log "[EEM] colorPick: index is not a number";
    };

    // Accepts either the palette index (0..7) or the control idc (90..97). The
    // button handler can only easily pass `ctrlId`, so both are normalised here
    // rather than doing arithmetic inside a config-defined event handler.
    if (_index >= 90) then { _index = _index - 90; };

    // The palette, from theme/tokens.json peerColors. Hardcoded here because a
    // CfgFunction cannot read the generated map without a lookup per frame; the
    // list is 8 entries and tools/theme.test.mjs asserts the server copy and the
    // tokens agree, so a palette change cannot reach one side only.
    private _palette = [
        [0.91, 0.773, 0.278], [0.29, 0.639, 0.878], [0.878, 0.416, 0.29], [0.494, 0.851, 0.341],
        [0.753, 0.478, 0.878], [0.29, 0.878, 0.753], [0.878, 0.373, 0.659], [0.627, 0.627, 0.29]
    ];
    private _n = count _palette;
    if (_index < 0) then { _index = 0 };
    if (_index >= _n) then { _index = _n - 1 };

    private _color = _palette select _index;
    missionNamespace setVariable ["EEM_myColor", _color];
    missionNamespace setVariable ["EEM_myColorIndex", _index];

    // Repaint the swatches: the chosen one gets a bright border, the others a
    // flat fill. A picker that does not show what is selected is a guess.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log text format ["[EEM] colour set to %1 (dialog closed)", _index];
    };
    for "_i" from 0 to (_n - 1) do {
        private _c = _d displayCtrl (90 + _i);
        if (isNull _c) then {
            _c = _d displayCtrl (210 + _i);
        };
        if (!isNull _c) exitWith {
            if (_i == _index) then {
                _c ctrlSetTextColor [0.949, 0.957, 0.961, 1];
            } else {
                _c ctrlSetTextColor [0.365, 0.4, 0.42, 1];
            };
        };
    };

    // Push it out immediately: the next presence frame carries the new colour, so
    // the change is visible without waiting for a rejoin.
    [] call EEM_fnc_presenceTick;
    diag_log text format ["[EEM] colour %1 chosen: %2", _index, _color];
    systemChat (["msg.colourChanged"] call EEM_fnc_tr);
