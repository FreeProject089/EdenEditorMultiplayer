    // Shows a message in the dock footer, as an Eden toast and in the RPT.
    //   [text, type]   type 0 info (default), 1 warning, 2 error
    // The footer keeps the message visible after the toast fades.
    params [["_text", "", [""]], ["_type", 0, [0]]];
    if (_text == "") exitWith {
        diag_log "[EEM] dockNote: empty text, nothing shown";
        false
    };
    private _f = [313932] call EEM_fnc_dockCtrl;
    if (!isNull _f) then { _f ctrlSetText _text; };
    uiNamespace setVariable ["EEM_dockNoteText", _text];
    [_text, _type] call EEM_fnc_menuSay;
    // No Eden toast outside Eden (main-menu prompt), so fall back to a hint.
    if (!is3DEN) then { hint _text; };
    true
