    private _label = profileName + " " + str round diag_tickTime;
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "snapshot.create"], ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]], ["label", _label]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    systemChat ("[EEM] " + (["msg.snapshotRequested"] call EEM_fnc_tr));
