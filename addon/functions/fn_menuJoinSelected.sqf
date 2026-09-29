    private _rows = missionNamespace getVariable ["EEM_lobbyRows", []];
    if !(_rows isEqualType []) exitWith {
        diag_log "[EEM] menuJoinSelected: no cached lobby rows";
    };
    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] menuJoinSelected: dialog not found"; };
    private _sel = lbCurSel (_d displayCtrl 32);
    if (_sel < 0) exitWith {
        systemChat ("[EEM] " + (["msg.pickLobby"] call EEM_fnc_tr));
    };
    if (_sel >= (count _rows)) exitWith {
        diag_log text format ["[EEM] menuJoinSelected: row %1 out of range (%2 rows)", _sel, count _rows];
    };

    private _l = _rows select _sel;
    if !(_l isEqualType []) exitWith { diag_log "[EEM] menuJoinSelected: malformed row" };

    // A locked lobby is not joinable from the list: the list publishes no join
    // code on purpose, and a code is exactly what a locked lobby needs. Say so
    // here and point at the box, rather than letting the server answer
    // 'code-required' with a message the user has to interpret.
    if (_l select 4) exitWith {
        systemChat ("[EEM] " + (["msg.lobbyLocked"] call EEM_fnc_tr));
    };

    private _map = createHashMapFromArray [
        ["v", 1],
        ["kind", "session.join"],
        ["code", ""],
        ["sessionId", (_l select 6)],
        ["password", ""],
        ["name", profileName],
        ["eemVersion", missionNamespace getVariable ["EEM_eemVersion", ""]],
        ["clientId", missionNamespace getVariable ["EEM_clientId", ""]]
    ];
    ["EEM", "send", [([_map] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] lobby.join by id for %1", _l select 6];
    systemChat (["msg.joining", _l select 0] call EEM_fnc_tr);
