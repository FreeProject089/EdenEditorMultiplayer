    // Live feedback while the user types: repaint the swatch, or say what is
    // wrong.
    //
    // Called from the field's StringChanged handler and again by Apply, so both
    // paths go through one piece of validation logic. It never writes
    // EEM_myColor - previewing a colour you have not applied would make the
    // swatch lie about what your marker looks like, and the swatch's whole job
    // is to not lie.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] colorValidate: dialog not found" };
    private _field = _d displayCtrl 87;
    private _swatch = _d displayCtrl 89;
    private _state = _d displayCtrl 86;
    if (isNull _field) exitWith { diag_log "[EEM] colorValidate: no field" };

    private _typed = ctrlText _field;
    if !(_typed isEqualType "") then { _typed = ""; };

    // Empty is not an error, it is a field nobody has filled in yet. Saying
    // "invalid" the instant the dialog opens would be the same noise as a real
    // rejection, and a message that fires on its own teaches people to ignore it.
    if (_typed == "") exitWith {
        if (!isNull _state) then {
            _state ctrlSetTextColor [0.761, 0.788, 0.804, 1];
            _state ctrlSetText (["you.colourHint"] call EEM_fnc_tr);
        };
        diag_log "[EEM] colorValidate: field empty, no verdict";
    };

    private _parsed = ["toRgb", _typed] call EEM_fnc_colorHex;
    private _ok = _parsed select 0;
    private _rgb = _parsed select 1;

    if !(_ok) then {
        if (!isNull _state) then {
            _state ctrlSetTextColor [0.945, 0.416, 0.290, 1];
            _state ctrlSetText (["you.badHex", _typed] call EEM_fnc_tr);
        };
        diag_log text format ["[EEM] colorValidate: %1 is not a valid hex colour", _typed];
        return;
    };

    if (!isNull _swatch) then { _swatch ctrlSetBackgroundColor (_rgb + [1]); };
    if (!isNull _state) then {
        _state ctrlSetTextColor [0.639, 0.749, 0.208, 1];
        _state ctrlSetText (["you.colourLooks", _typed] call EEM_fnc_tr);
    };
    diag_log text format ["[EEM] colorValidate: %1 accepted as %2", _typed, _rgb];
