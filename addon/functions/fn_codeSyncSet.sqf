    // Host toggle of the code gate for the whole session.
    //   [bool] call EEM_fnc_codeSyncSet  ->  bool (true = request sent)
    // Sends lobby.settings { allowInit }; the server obeys only the host. The server's lobby.state
    // reaches every member and fn_applySessionSettings records that the session shares scripts;
    // each member's own consent (fn_codeConsent) decides whether they run there.
    params [["_on", false, [true]]];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if (_sid == "") exitWith {
        diag_log "[EEM] codeSyncSet: not in a session";
        false
    };
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith {
        diag_log "[EEM] codeSyncSet: not joined yet";
        false
    };
    private _m = createHashMapFromArray [
        ["v", 1], ["kind", "lobby.settings"], ["sessionId", _sid],
        ["clientId", missionNamespace getVariable ["EEM_clientId", ""]],
        ["settings", createHashMapFromArray [["allowInit", _on]]]
    ];
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    // The host turning code sync on accepts the session's scripts on this PC too (fn_codeConsent); off
    // keeps the recorded answer for when it comes back on.
    if (_on) then { ["set", true] call EEM_fnc_codeConsent; };
    diag_log text format ["[EEM] codeSyncSet: asked the server for allowInit=%1 (host only)", _on];
    true
