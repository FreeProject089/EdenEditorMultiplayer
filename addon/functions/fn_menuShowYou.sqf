    // Pre-fill the YOU tab: current display name, current colour as hex, and the
    // swatch showing it. Runs on tab entry, so it always reflects reality even if
    // the colour was changed by presence state or a restored snapshot.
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

    // The hex is RECOMPUTED from the stored colour rather than kept alongside
    // it, so the two cannot drift apart. fn_colorHex owns that conversion,
    // because the picker, this and the presence frame all need it and one
    // implementation is the only way they agree.
    private _col = missionNamespace getVariable ["EEM_myColor", []];
    if !((_col isEqualType []) && {(count _col) == 3}) then {
        _col = [0.263, 0.478, 0.133];
    };
    missionNamespace setVariable ["EEM_myColor", _col];

    private _converted = ["toHex", _col] call EEM_fnc_colorHex;
    private _ok = _converted select 0;
    private _hex = "#437A22";
    if _ok then { _hex = _converted select 1; };

    private _field = _d displayCtrl 87;
    if (!isNull _field) then { _field ctrlSetText _hex; };
    private _swatch = _d displayCtrl 89;
    if (!isNull _swatch) then { _swatch ctrlSetBackgroundColor (_col + [1]); };
    private _state = _d displayCtrl 86;
    if (!isNull _state) then {
        _state ctrlSetTextColor [0.639, 0.749, 0.208, 1];
        _state ctrlSetText (["you.colourSet", _hex] call EEM_fnc_tr);
    };
    diag_log text format ["[EEM] menuShowYou: name %1, colour %2", _name, _hex];
