    // Ask the server for the public lobby list. The addon has no HTTP client:
    // everything goes through callExtension, so this is a protocol message and
    // the answer comes back through the normal poll, handled by
    // fn_dispatchMsg -> session.list -> fn_menuShowLobbies.
    private _body = [createHashMapFromArray [["v", 1], ["kind", "session.list"]]] call EEM_fnc_msgToJson;
    ["EEM", "send", [_body]] call EEM_fnc_extCall;

    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] menuRequestLobbies: requested (dialog closed)"; };
    // Say something while waiting: an empty list with no explanation reads as
    // "there are no lobbies" when the truth is "the answer has not arrived".
    private _empty = _d displayCtrl 33;
    if (!isNull _empty) exitWith { _empty ctrlSetText "loading lobbies..."; };
    diag_log "[EEM] session.list requested";
    // The lobby list is about to be on screen, so it is the moment the terrain
    // is re-asserted. Cheap (it only sends on a change) and it keeps the list
    // honest for a host who switched map after creating the room.
    [] call EEM_fnc_lobbyReportMap;
