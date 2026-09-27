    // Pre-fill the YOU tab: current display name, the selected cell, and the hex
    // readout. Runs on tab entry, so it always reflects reality even if the
    // colour was changed by presence state or a restored snapshot.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuShowYou: dialog not found";
    };

    private _name = missionNamespace getVariable ["EEM_name", ""];
    if !(_name isEqualType "") then { _name = "" };
    private _edit = _d displayCtrl 83;
    if (!isNull _edit) then {
        if ((ctrlText _edit) == "") then { _edit ctrlSetText (if (_name == "") then { profileName } else { _name }); };
    };

    private _cell = missionNamespace getVariable ["EEM_myColorIndex", -1];
    if !(_cell isEqualType 0) then { _cell = -1 };
    if ((_cell < 0) || {_cell > 39}) then { _cell = 12 };
    missionNamespace setVariable ["EEM_myColorIndex", _cell];

    for "_i" from 0 to 39 do {
        private _c = _d displayCtrl (400 + _i);
        if (!isNull _c) exitWith {
            if (_i == _cell) then {
                _c ctrlSetTextColor [0.949, 0.957, 0.961, 1];
            } else {
                _c ctrlSetTextColor [0.055, 0.063, 0.071, 1];
            };
        };
    };

    private _state = _d displayCtrl 86;
    if (!isNull _state) then { _state ctrlSetText (["you.colourState", _cell + 1, 40] call EEM_fnc_tr); };

    // The hex readout is recomputed from the stored colour rather than kept
    // alongside it, so the two cannot disagree. One helper, used by the picker
    // and by this, because two implementations of a hex conversion is one too
    // many and the disagreement would only show up in a screenshot.
    private _col = missionNamespace getVariable ["EEM_myColor", []];
    if ((_col isEqualType []) && {(count _col) == 3}) then {
        private _digits = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "A", "B", "C", "D", "E", "F"];
        private _hex = "";
        for "_i" from 0 to 2 do {
            private _n = round ((_col select _i) * 255);
            private _hi = floor (_n / 16);
            _hex = _hex + (_digits select _hi) + (_digits select (_n - (_hi * 16)));
        };
        private _readout = _d displayCtrl 89;
        if (!isNull _readout) then { _readout ctrlSetText ("#" + _hex); };
    };
    diag_log text format ["[EEM] menuShowYou: cell %1 of 40", _cell];
