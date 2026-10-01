    // Tell the user something, where they can actually see it.
    //
    // systemChat is NOT drawn in the Eden editor, so every "[EEM] ..." line the
    // menu functions used to print was invisible to the person who caused it.
    // BIS_fnc_3DENNotification is the Eden-native toast. The text also goes to
    // the RPT (so a report can quote it) and to the panel if one is open, where
    // it shows as a toast in the page.
    //
    //   [text]            info
    //   [text, 1]         warning
    //   [text, 2]         error
    params [["_text", "", [""]], ["_type", 0, [0]]];
    if (_text == "") exitWith {
        diag_log "[EEM] menuSay: called with an empty text, nothing shown";
    };
    diag_log text format ["[EEM] say(%1): %2", _type, _text];
    if (is3DEN) then {
        [_text, _type] call BIS_fnc_3DENNotification;
    };
    private _kind = "";
    if (_type >= 2) then { _kind = "err"; };
    if (_type == 1) then { _kind = "err"; };
    private _toast = createHashMapFromArray [["text", _text], ["kind", _kind]];
    ["toast", _toast] call EEM_fnc_panelPush;
    true
