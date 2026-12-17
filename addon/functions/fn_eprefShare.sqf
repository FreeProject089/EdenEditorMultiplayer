    // "Share my editor preferences": offer this PC's editor preferences to the others in the session.
    //   call EEM_fnc_eprefShare  ->  true when the offer was sent
    // Nothing changes anywhere when this runs: each other player gets one small notice and decides
    // (fn_onPrefsOffer, fn_eprefAnswer). The offer is the frame prefs.offer { items: [[id, value], ...] },
    // relayed by the server to the other members as prefs.state. A server that does not announce
    // the feature "prefsOffer" would answer unknown-kind, so the offer is not sent to it and the
    // player is told why. At most one offer per 10 s.
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith {
        [(["eprefs.needSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        false
    };
    if (!("prefsOffer" in (missionNamespace getVariable ["EEM_serverFeatures", []]))) exitWith {
        diag_log "[EEM] eprefShare: not sent, the server does not announce prefsOffer";
        [(["eprefs.noServer"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        false
    };
    if ((diag_tickTime - (missionNamespace getVariable ["EEM_eprefShareAt", -100])) < 10) exitWith {
        diag_log "[EEM] eprefShare: not sent, one offer per 10 s";
        [(["eprefs.wait"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        false
    };
    private _mine = call EEM_fnc_eprefRead;
    if ((count _mine) == 0) exitWith {
        diag_log "[EEM] eprefShare: not sent, no editor preference could be read here";
        [(["eprefs.nothing"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        false
    };
    missionNamespace setVariable ["EEM_eprefShareAt", diag_tickTime];
    private _items = [];
    { _items pushBack [_x, _y]; } forEach _mine;
    ["prefs.offer", createHashMapFromArray [["items", _items]]] call EEM_fnc_actSend;
    diag_log text format ["[EEM] eprefShare: offered %1 editor preference(s)", count _items];
    [(["eprefs.sent", count _items] call EEM_fnc_tr)] call EEM_fnc_dockNote;
    true
