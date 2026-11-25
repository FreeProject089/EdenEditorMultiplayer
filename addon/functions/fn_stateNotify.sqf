    // One on-screen line per state transition, never the same one twice.
    //   ["listening"|"session", text, key] call EEM_fnc_stateNotify  ->  true when shown
    // systemChat lines cannot be withdrawn, so duplicates are prevented up front: the same
    // key within 60 s is dropped (session.created and the launch intent both announce a
    // session), and "listening" is dropped once a session has been announced.
    params [["_state", "", [""]], ["_text", "", [""]], ["_key", "", [""]]];
    if (_text == "") exitWith { diag_log "[EEM] stateNotify: empty text, nothing shown"; false };
    private _last = uiNamespace getVariable ["EEM_notifyKey", ""];
    private _at = uiNamespace getVariable ["EEM_notifyAt", -100];
    private _full = _state + ":" + _key;
    if ((_full == _last) && {(diag_tickTime - _at) < 60}) exitWith {
        diag_log text format ["[EEM] stateNotify: duplicate %1 dropped", _full];
        false
    };
    if ((_state == "listening") && {(uiNamespace getVariable ["EEM_notifySession", false])}) exitWith {
        diag_log "[EEM] stateNotify: listening dropped, a session is already announced";
        false
    };
    if (_state == "session") then { uiNamespace setVariable ["EEM_notifySession", true]; };
    if (_state == "listening") then { uiNamespace setVariable ["EEM_notifySession", false]; };
    uiNamespace setVariable ["EEM_notifyKey", _full];
    uiNamespace setVariable ["EEM_notifyAt", diag_tickTime];
    diag_log text format ["[EEM] stateNotify: %1 shown", _full];
    systemChat _text;
    true
