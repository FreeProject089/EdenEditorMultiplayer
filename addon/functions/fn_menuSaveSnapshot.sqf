    // Ask the server to save a snapshot, labelled with the profile name and a tick count.
    private _label = profileName + " " + str round diag_tickTime;
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "snapshot.create"], ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]], ["label", _label]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    [(["msg.snapshotRequested"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
