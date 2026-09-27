    // Wipes the local mission and rebuilds it from the latest server snapshot.
    // Never automatic, and never on a single press: losing unsaved work to a
    // misclick is not acceptable, so this asks once.
    if (!(["snapshot.restore", 8] call EEM_fnc_menuArm)) exitWith {
        systemChat "[EEM] restore REPLACES this mission with the latest server snapshot. Press it again within 8s to confirm";
    };

    diag_log "[EEM] restore confirmed by user";
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "snapshot.restore"], ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
