    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuJoinByCode: dialog not found";
    };
    private _code = ctrlText (_d displayCtrl 35);
    private _pass = ctrlText (_d displayCtrl 37);
    if !(_code isEqualType "") exitWith { diag_log "[EEM] menuJoinByCode: code is not text" };
    // The server normalises case, but trimming here means an empty box is
    // caught locally with a clear message instead of as 'bad-code'.
    _code = (toUpper (toString _code)) trim [0];
    if (_code == "") exitWith {
        systemChat ("[EEM] " + (["msg.typeCode"] call EEM_fnc_tr));
    };

    private _map = createHashMapFromArray [
        ["v", 1],
        ["kind", "session.join"],
        ["code", _code],
        ["password", _pass],
        ["name", profileName],
        ["eemVersion", missionNamespace getVariable ["EEM_eemVersion", ""]],
        ["clientId", missionNamespace getVariable ["EEM_clientId", ""]]
    ];
    ["EEM", "send", [([_map] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] lobby.join sent for code %1 (password %2)", _code, if (_pass == "") then { "no" } else { "yes" }];
    systemChat (["msg.joining", _code] call EEM_fnc_tr);
