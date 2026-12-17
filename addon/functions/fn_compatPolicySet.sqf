    // Host choice of which compatibility sheets may run their mod's code on every member.
    //   [policy, dryRun?] call EEM_fnc_compatPolicySet  ->  bool (request sent) or the message (dry run)
    //   policy: "off" | "reviewed" | "all"
    // Sends lobby.settings { compatCode }; the server obeys only the host and every member gets
    // the new value through fn_applySessionSettings, as with allowInit.
    params [["_pol", "", [""]], ["_dry", false, [false]]];
    if (!(_pol in ["off", "reviewed", "all"])) exitWith { diag_log text format ["[EEM] compatPolicySet REFUSED: '%1' is not off, reviewed or all", _pol]; false };
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _m = createHashMapFromArray [
        ["v", 1], ["kind", "lobby.settings"], ["sessionId", _sid],
        ["clientId", missionNamespace getVariable ["EEM_clientId", ""]],
        ["settings", createHashMapFromArray [["compatCode", _pol]]]
    ];
    if (_dry) exitWith { _m };
    if (_sid == "") exitWith { diag_log "[EEM] compatPolicySet: not in a session"; false };
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith { diag_log "[EEM] compatPolicySet: not joined yet"; false };
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] compatPolicySet: asked the server for compatCode=%1 (host only)", _pol];
    true
