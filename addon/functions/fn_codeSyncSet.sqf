    // Host toggle of the code gate: ask the server to turn code sync on or off for the
    // whole session.
    //
    //   [bool] call EEM_fnc_codeSyncSet  ->  bool (true = request sent)
    //
    // Sends `lobby.settings { settings: { allowInit } }`. Only the host is obeyed (the
    // server answers lobby-denied to anyone else). Nothing changes locally here: the
    // server broadcasts lobby.state to every member, host included, and
    // fn_applySessionSettings sets EEM_allowInit from it, so all members flip together.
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
    diag_log text format ["[EEM] codeSyncSet: asked the server for allowInit=%1 (host only)", _on];
    true
