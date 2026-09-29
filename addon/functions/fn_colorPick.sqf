    params ["_idc"];
    if !(_idc isEqualType 0) exitWith {
        diag_log "[EEM] colorPick: idc is not a number";
    };

    // A remembered default, idc 200 + index. Clicking one FILLS THE FIELD; it
    // does not apply.
    //
    // That is a deliberate change from the grid, where a click applied at once.
    // With a hex field in the panel the user can see and correct what they
    // picked, and Apply is one click away. A picker that applies on every click
    // cannot be corrected, only redone - and with the old grid that meant
    // hunting through forty cells for the right one again.
    if ((_idc < 200) || {_idc > 207}) exitWith {
        diag_log text format ["[EEM] colorPick: idc %1 is not a preset", _idc];
    };
    private _i = _idc - 200;

    // The colour comes from the GENERATED theme table, not from reading the
    // button back.
    //
    // The obvious version was `_btn ctrlBackgroundColor`, and it is a COMPILE
    // error: Arma has ctrlSetBackgroundColor to write a control's background and
    // no matching reader, so the engine reported "Error ; manquant" at
    // `ctrlBackgroundColor` and refused to compile fn_colorPick.sqf AT ALL. A
    // single bad symbol in one file takes the whole file down, so the picker was
    // dead while every other function kept working.
    //
    // The table is generated into fn_themeColor.sqf from theme/tokens.json, so
    // the value still comes from one source - and tools/theme.test.mjs is what
    // keeps the config's eight colorBackground[] values equal to it.
    private _rgb = (call EEM_fnc_themeColor) getOrDefault [(format ["peerColors.%1", _i]), [0, 0, 0, 1]];
    if (count _rgb < 3) exitWith {
        diag_log text format ["[EEM] colourPick: preset %1 is not in the theme table", _i];
    };
    private _hex = ["toHex", _rgb] call EEM_fnc_colorHex;
    private _ok = _hex select 0;
    if !(_ok) exitWith {
        diag_log text format ["[EEM] colourPick: preset %1 could not be converted", _i];
    };
    private _text = _hex select 1;

    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log text format ["[EEM] colourPick: dialog not found, preset %1 is %2", _i, _text];
    };
    private _field = _d displayCtrl 87;
    if (!isNull _field) then { _field ctrlSetText _text; };
    private _swatch = _d displayCtrl 89;
    if (!isNull _swatch) then { _swatch ctrlSetBackgroundColor _rgb; };
    private _state = _d displayCtrl 86;
    if (!isNull _state) then {
        _state ctrlSetTextColor [0.639, 0.749, 0.208, 1];
        _state ctrlSetText (["you.colourPicked", _text] call EEM_fnc_tr);
    };
    diag_log text format ["[EEM] colourPick: preset %1 -> %2 (not applied yet)", _i, _text];
