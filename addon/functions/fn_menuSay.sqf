    // Show a message to the user: Eden notification, RPT line and dock toast.
    //   [text, type]   type: 0 info, 1 warning, 2 error
    // systemChat is not drawn in Eden, hence BIS_fnc_3DENNotification.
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
