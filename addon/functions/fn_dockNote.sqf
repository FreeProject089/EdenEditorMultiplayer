    // Shows a message in the dock footer (the result line), as an Eden toast and in the RPT.
    // The answer to a command typed in the command line goes to that card's answer area instead
    // of the toast (fn_cmdOut "catch": the person is looking at the card); the footer keeps it too.
    //   [text, type] call EEM_fnc_dockNote  ->  true (false for an empty text)
    //   type 0 info (default), 1 warning, 2 error
    // The footer keeps the message visible after the toast fades, coloured by its type
    // (fn_dockRefresh paints it from uiNamespace "EEM_dockNoteType").
    params [["_text", "", [""]], ["_type", 0, [0]]];
    // Often the server's "message" for a refusal: shown as plain, bounded text (fn_netText; line
    // feeds kept, the command card's own answers have several lines).
    _text = [_text, 1000, true] call EEM_fnc_netText;
    if (_text == "") exitWith {
        diag_log "[EEM] dockNote: empty text, nothing shown";
        false
    };
    if (!(_type in [0, 1, 2])) then { _type = 0; };
    private _card = ["catch", _text, _type] call EEM_fnc_cmdOut;
    private _f = [313932] call EEM_fnc_dockCtrl;
    if (!isNull _f) then {
        _f ctrlSetText _text;
        _f ctrlSetTextColor (["color", ["note0", "note1", "note2"] select _type] call EEM_fnc_dockGeom);
    };
    uiNamespace setVariable ["EEM_dockNoteText", _text];
    uiNamespace setVariable ["EEM_dockNoteType", _type];
    if (_card isEqualTo true) then {
        diag_log text format ["[EEM] say(%1) in the command card: %2", _type, _text];
        // The main menu's EEM screen (its command prompt) has no card to show it in.
        if (!is3DEN) then { hint _text; };
    } else {
        [_text, _type] call EEM_fnc_menuSay;
        // No Eden toast outside Eden (main-menu prompt), so fall back to a hint.
        if (!is3DEN) then { hint _text; };
    };
    true
