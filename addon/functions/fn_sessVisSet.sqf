    // Host switch of a running session between public and private.
    //   [sid, "public"|"private"] call EEM_fnc_sessVisSet        ->  true when the request was sent
    //   [sid, "public"|"private", true] call EEM_fnc_sessVisSet  ->  the lobby.settings message, not sent
    //                                                                (the autotest reads it), or false
    // Sends lobby.settings { visibility }, the same message as the code gate (fn_codeSyncSet). The
    // server obeys the host and a session admin only (handlers2.rs lobby.settings) and answers with
    // lobby.state to every member, which fn_applySessionSettings records for the session card.
    if ((count _this) < 2) exitWith { diag_log "[EEM] sessVisSet: needs [sessionId, visibility]"; false };
    private _sid = _this select 0;
    private _vis = _this select 1;
    private _dry = ((count _this) > 2) && {(_this select 2) isEqualTo true};
    if ((!(_sid isEqualType "")) || {_sid == ""}) exitWith { diag_log "[EEM] sessVisSet: no session id, nothing sent"; false };
    if (!(_vis in ["public", "private"])) exitWith { diag_log text format ["[EEM] sessVisSet: %1 is not public or private, nothing sent", _vis]; false };
    private _host = ((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid) || {(missionNamespace getVariable ["EEM_myRole", ""]) in ["host", "admin"]};
    if ((!_host) && {!_dry}) exitWith { diag_log "[EEM] sessVisSet: this client is not the host or a session admin, nothing sent"; false };
    private _m = createHashMapFromArray [
        ["v", 1], ["kind", "lobby.settings"], ["sessionId", _sid],
        ["clientId", missionNamespace getVariable ["EEM_clientId", ""]],
        ["settings", createHashMapFromArray [["visibility", _vis]]]
    ];
    if (_dry) exitWith { _m };
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] sessVisSet: asked the server to make session %1 %2", _sid, _vis];
    true
