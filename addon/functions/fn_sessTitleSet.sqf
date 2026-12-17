    // The host renames the running session: the name in the session list and in everyone's panel.
    //   [sid, title] call EEM_fnc_sessTitleSet        ->  true when the request was sent
    //   [sid, title, true] call EEM_fnc_sessTitleSet  ->  the lobby.settings message, not sent (the
    //                                                    autotest reads it), or false
    // Sends lobby.settings { title }, like the visibility switch (fn_sessVisSet). The server obeys
    // the host and a session admin only, keeps 64 characters, and answers every member with
    // lobby.state, whose settings.title fn_applySessionSettings turns into the new name everywhere
    // (status line, Rejoin, the app through hosting.session).
    if ((count _this) < 2) exitWith { diag_log "[EEM] sessTitleSet: needs [sessionId, title]"; false };
    private _sid = _this select 0;
    private _t = _this select 1;
    private _dry = ((count _this) > 2) && {(_this select 2) isEqualTo true};
    if ((!(_sid isEqualType "")) || {_sid == ""}) exitWith { diag_log "[EEM] sessTitleSet: no session id, nothing sent"; false };
    if (!(_t isEqualType "")) exitWith { diag_log "[EEM] sessTitleSet: the title is not text, nothing sent"; false };
    // Control characters out, spaces trimmed; the same 64 characters the server keeps.
    _t = trim (toString ((toArray _t) select { (_x >= 32) && {_x != 127} }));
    if ((count _t) > 64) then { _t = _t select [0, 64]; };
    if (_t == "") exitWith { diag_log "[EEM] sessTitleSet: empty title, nothing sent"; false };
    private _host = ((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid) || {(missionNamespace getVariable ["EEM_myRole", ""]) in ["host", "admin"]};
    if ((!_host) && {!_dry}) exitWith { diag_log "[EEM] sessTitleSet: this client is not the host or a session admin, nothing sent"; false };
    private _m = createHashMapFromArray [
        ["v", 1], ["kind", "lobby.settings"], ["sessionId", _sid],
        ["clientId", missionNamespace getVariable ["EEM_clientId", ""]],
        ["settings", createHashMapFromArray [["title", _t]]]
    ];
    if (_dry) exitWith { _m };
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] sessTitleSet: asked the server to rename session %1 (%2 characters)", _sid, count _t];
    true
