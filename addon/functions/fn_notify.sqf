    // Eden notification with an explicit duration.
    //   [text, type] call EEM_fnc_notify  ->  true when shown   (type: 0 info, 1 warning, 2 error)
    // BIS_fnc_3DENNotification derives its default duration from a division by the banner's line
    // height, which is 0 while the Eden display is not ready: uiSleep then gets NaN and throws.
    params [["_text", "", [""]], ["_type", 0, [0]]];
    // Often a server's words (a refusal, a member's name): no control, bidi or zero-width
    // characters (line feeds kept), and at most 400 characters, so a long reply cannot cover the
    // editor (fn_netText).
    _text = [_text, 400, true] call EEM_fnc_netText;
    if (!is3DEN) exitWith { false };
    if (_text == "") exitWith { diag_log "[EEM] notify: empty text, nothing shown"; false };
    if (isNull (findDisplay 313)) exitWith { diag_log text format ["[EEM] notify: Eden display not ready, not shown: %1", _text]; false };
    // BIS_fnc_3DENNotification draws structured text: "<" starts markup and "&" an entity, so a
    // help line with "join <code>" raised "XML parsing error" in the 0.6.0 run 4 (11:28). The
    // strings no longer carry them (tools/i18n.test.mjs); anything else (a name, a server reply)
    // is made plain here. &lt; is not used: it is not measured to render in this control.
    if (("<" in _text) || {("&" in _text)}) then {
        _text = ((((_text splitString "<") joinString "(") splitString ">") joinString ")");
        _text = (_text splitString "&") joinString "+";
        if (!((missionNamespace getVariable ["EEM_onceNotifyMarkup", false]) isEqualTo true)) then {
            missionNamespace setVariable ["EEM_onceNotifyMarkup", true];
            diag_log text format ["[EEM] notify: markup characters made plain before display (logged once): %1", _text];
        };
    };
    private _secs = 2 + ceil ((count _text) / 70);
    if (_secs > 8) then { _secs = 8; };
    [_text, _type, _secs] call BIS_fnc_3DENNotification;
    true
