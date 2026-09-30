    // Wipes the local mission and rebuilds it from a server snapshot.
    // Never automatic, and never on a single press: losing unsaved work to a
    // misclick is not acceptable, so this asks once.
    //
    //   [] call EEM_fnc_menuRestore            the latest snapshot
    //   [revision] call EEM_fnc_menuRestore    that snapshot (the panel's Restore)
    //
    // The panel has already shown its own confirmation dialog, so it pre-arms the
    // "snapshot.restore" key (fn_panelCall) and this call is the confirming press.
    params [["_rev", -1, [0]]];
    if (!(["snapshot.restore", 8] call EEM_fnc_menuArm)) exitWith {
        [(["msg.restoreConfirm"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    };

    diag_log text format ["[EEM] restore confirmed by user (revision %1)", _rev];
    private _m = createHashMapFromArray [["v", 1], ["kind", "snapshot.restore"], ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]]];
    if (_rev >= 0) then { _m set ["revision", _rev]; };
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
