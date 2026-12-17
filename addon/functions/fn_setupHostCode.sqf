    // Sends the host's default for init and code sync (first-start setup) once per hosted session.
    //   [] call EEM_fnc_setupHostCode  ->  true when the request went out
    // fn_dockTap sets uiNamespace EEM_codeDefaultSid on session.created and keeps the last
    // lobby.state settings in EEM_codeDefaultLobby [sessionId, visibility, allowInit, hostId];
    // fn_dockRefresh and fn_dockTap call this until it has sent or found nothing to change.
    private _sid = uiNamespace getVariable ["EEM_codeDefaultSid", ""];
    if (!(_sid isEqualType "") || {_sid == ""}) exitWith { false };
    private _l = uiNamespace getVariable ["EEM_codeDefaultLobby", []];
    if (!(_l isEqualType []) || {(count _l) < 4}) exitWith { false };
    if (!((_l select 0) isEqualTo _sid)) exitWith { false };
    if (!((_l select 3) isEqualTo (missionNamespace getVariable ["EEM_clientId", ""]))) exitWith {
        uiNamespace setVariable ["EEM_codeDefaultSid", ""];
        diag_log "[EEM] setupHostCode: not the host of this session, default not sent";
        false
    };
    if ((profileNamespace getVariable ["EEM_setupVersion", 0]) < 1) exitWith {
        uiNamespace setVariable ["EEM_codeDefaultSid", ""];
        diag_log "[EEM] setupHostCode: no first-start choice, the server default stays";
        false
    };
    private _pub = (_l select 1) isEqualTo "public";
    private _want = ([profileNamespace getVariable ["EEM_codeDefaultPrivate", "on"], profileNamespace getVariable ["EEM_codeDefaultPublic", "off"]] select _pub) isEqualTo "on";
    if (((_l select 2) isEqualTo true) isEqualTo _want) exitWith {
        uiNamespace setVariable ["EEM_codeDefaultSid", ""];
        // The first-start choice "on" is this host's own consent to the scripts of the session it created.
        if (_want) then { ["set", true] call EEM_fnc_codeConsent; };
        diag_log text format ["[EEM] setupHostCode: allowInit already %1 (%2 session)", _want, _l select 1];
        false
    };
    private _r = ["EEM_fnc_codeSyncSet", [_want], ""] call EEM_fnc_dockHook;
    if (!(_r isEqualTo true)) exitWith { false };
    uiNamespace setVariable ["EEM_codeDefaultSid", ""];
    diag_log text format ["[EEM] setupHostCode: allowInit=%1 asked for the new %2 session", _want, _l select 1];
    true
