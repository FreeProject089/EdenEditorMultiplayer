    // Remember the session this client is in, for "Rejoin" (dock, EEM menu, Connect).
    //
    //   [session.state message] call EEM_fnc_lastSessionNote  ->  true when noted
    //
    // missionNamespace EEM_sessionTitle (the dock label) and profileNamespace EEM_lastSession =
    // [url, sessionId, title, world]. The profile is on disk, so it never holds the resume token:
    // that one is bound to this process's clientId and stays in uiNamespace (fn_previewMirror).
    params [["_m", createHashMap, [createHashMap]]];
    private _sid = _m getOrDefault ["sessionId", ""];
    private _title = "";
    private _ss = createHashMap;
    private _st = createHashMap;
    if (!(_sid isEqualType "")) then { _sid = ""; };
    if (_sid == "") exitWith {
        diag_log "[EEM] lastSession: session.state without a sessionId, nothing noted";
        false
    };
    _ss = _m getOrDefault ["session", createHashMap];
    if (_ss isEqualType createHashMap) then { _st = _ss getOrDefault ["settings", createHashMap]; };
    if (_st isEqualType createHashMap) then { _title = _st getOrDefault ["title", ""]; };
    if (!(_title isEqualType "")) then { _title = ""; };
    missionNamespace setVariable ["EEM_sessionTitle", _title];
    uiNamespace setVariable ["EEM_leftSid", ""];
    profileNamespace setVariable ["EEM_lastSession", [missionNamespace getVariable ["EEM_menuUrl", ""], _sid, _title, worldName]];
    true
