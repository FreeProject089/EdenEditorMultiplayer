    // Say something where the user looks: the footer of the dock, an Eden toast and the RPT.
    //
    //   [text]          information
    //   [text, 1]       warning
    //   [text, 2]       error
    //
    // menuSay does the Eden notification and the RPT line; the footer keeps the last
    // message visible after the toast is gone.
    params [["_text", "", [""]], ["_type", 0, [0]]];
    if (_text == "") exitWith {
        diag_log "[EEM] dockNote: empty text, nothing shown";
        false
    };
    private _f = [313932] call EEM_fnc_dockCtrl;
    if (!isNull _f) then { _f ctrlSetText _text; };
    uiNamespace setVariable ["EEM_dockNoteText", _text];
    [_text, _type] call EEM_fnc_menuSay;
    // Outside Eden there is no Eden toast: the main-menu prompt reports with a hint.
    if (!is3DEN) then { hint _text; };
    true
