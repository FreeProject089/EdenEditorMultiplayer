    params ["_url", "_sessionId", "_clientId", "_name", ["_reuse", false]];
    // _reuse (0.4.9, return from an Eden preview, Rejoin on a live socket): when the extension's
    // socket is up (or reconnecting by itself), it is KEPT and only the join is sent on it.
    // Calling connect there tore the session down (RPT 0.4.8: the Connect click after a preview
    // closed the socket that was still in the session and reopened it in listen mode).
    private _keep = "";
    if (_reuse isEqualTo true) then {
        _keep = [] call EEM_fnc_previewExtState;
        if (!(_keep in ["up", "down"])) then { _keep = ""; };
    };
    // Never connect as "default" and never without a clientId: see fn_connectArgs.
    private _ca = [_sessionId, _clientId] call EEM_fnc_connectArgs;
    _sessionId = _ca select 0;
    _clientId = _ca select 1;
    // Connecting to a DIFFERENT session than the one this client was in: forget
    // the old one's watermark, identity maps, undo stacks and queued ops first.
    // Reconnecting to the SAME session keeps them on purpose (since=lastApplied).
    private _prevSession = missionNamespace getVariable ["EEM_sessionId", ""];
    if ((_prevSession != "") && {(_prevSession != _sessionId)}) then {
        ["session"] call EEM_fnc_resetSessionState;
    };
    // Joined = the server has answered a join (session.state). Until then
    // nothing is captured and no presence is sent (fn_captureTick, fn_pump).
    missionNamespace setVariable ["EEM_joined", false];
    // The name is the display name the person chose in the panel; a caller that
    // passes the bare profile name (older call sites) gets the same treatment.
    if ((_name == "") || {_name == profileName}) then { _name = call EEM_fnc_myName; };
    missionNamespace setVariable ["EEM_sessionId", _sessionId];
    missionNamespace setVariable ["EEM_clientId", _clientId];
    // A new transport: assume the socket is coming up until the extension says
    // otherwise (fn_extWsState polls it once a second).
    missionNamespace setVariable ["EEM_wsUp", true];
    missionNamespace setVariable ["EEM_wsConfirmed", false];
    missionNamespace setVariable ["EEM_wsStateAt", -10];
    missionNamespace setVariable ["EEM_wsErr", ""];
    private _res = ["ok", 0, 0];
    if (_keep == "") then {
        _res = "EEM" callExtension ["connect", [_url, _sessionId, _clientId, _name]];
    } else {
        diag_log text format ["[EEM] transport kept: the extension socket is %1, no connect (session=%2)", _keep, _sessionId];
    };
    // Is the extension even loaded? ["",-1,403] is the BattlEye block (measured
    // 2026-10-01): nothing below can work, so say why and stop, instead of a bare
    // OFFLINE. No retry timer exists; the user presses Connect again.
    private _es = [_res] call EEM_fnc_extState;
    if (_es != "ok") exitWith {
        missionNamespace setVariable ["EEM_connected", false];
        diag_log text format ["[EEM] transport NOT started: extension %1 res=%2 - %3", _es, _res, (["panel.msg.extBlocked"] call EEM_fnc_tr)];
        [(["panel.msg.extBlocked"] call EEM_fnc_tr), 2] call EEM_fnc_menuSay;
        false
    };
    // connect() forgets the resume token the extension held. Hand the stored one
    // back when it belongs to this (session, clientId), so that the extension
    // rejoin after a dropped socket presents it. Never logged.
    private _tkm = createHashMap;
    [_tkm, _sessionId] call EEM_fnc_identityAttach;
    private _tk = _tkm getOrDefault ["resumeToken", ""];
    if (_tk != "") then { ["EEM", "resume", [_tk]] call EEM_fnc_extCall; };
    // Array form returns [result, returnCode, errorCode]. A non-empty result
    // with rc != 0 is still a FAILURE (ENGINE-VERIFIED: "bad url" + true bug).
    private _rc = -99;
    if ((_res isEqualType []) && {(count _res) > 1}) then { _rc = _res select 1; };
    if (!(_rc isEqualType 0)) then { _rc = -99; };
    missionNamespace setVariable ["EEM_connected", (_rc == 0)];
    diag_log text format ["[EEM] transport connect rc=%1 res=%2", _rc, _res];
    // Version handshake (docs/COMPAT.md). eemVersion comes from CfgPatches
    // versionStr — the same string the server compares — and armaVersion from
    // the profile. BOTH were previously absent, so the server treated every
    // real client as a "legacy client" and the incompatible-eem gate was
    // never actually exercised. isNil guards: a stripped/missing config entry
    // must not turn into "undefined" (see fn_autotest AT16b).
    private _eemVer = "";
    private _leaf = configFile >> "CfgPatches" >> "EEM" >> "versionStr";
    // A config ENTRY is typeName "CONFIG" and stringifies to its PATH, so `>>`
    // alone hands back "bin\config.bin/CfgPatches/EEM/versionStr" rather than
    // the value. getText pulls the leaf's string out (ENGINE-VERIFIED
    // 2026-09-27: the earlier isEqualType configFile guard silently reported
    // 0.0.0). The probe is logged so a future failure is diagnosable.
    private _v = getText _leaf;
    diag_log text format ["[EEM] versionStr probe entry=%1 value=%2", _leaf, _v];
    if (!isNil "_v") then {
        if ((_v isEqualType "") && {_v != ""}) then { _eemVer = _v; };
    };
    if (_eemVer == "") then { _eemVer = "0.0.0"; };
    private _armaVer = "0.0.0";
    if ((productVersion isEqualType "") && {productVersion != ""}) then { _armaVer = productVersion; };
    missionNamespace setVariable ["EEM_eemVersion", _eemVer];
    missionNamespace setVariable ["EEM_armaVersion", _armaVer];
    diag_log text format ["[EEM] version handshake eem=%1 arma=%2", _eemVer, _armaVer];

    // Listen mode: connected, but not in a session.
    //
    // An empty sessionId means "sit on the wire and wait", and that is the mode
    // the web interface needs. It holds the session list, the branch list and
    // the activity feed, because Eden has no webview - but a client still has to
    // JOIN from inside the game, since that is where collect3DENHistory and the
    // 3DEN world live. So the browser decides and the addon obeys: it connects
    // with no session, asks what there is, and waits for a join.request.
    //
    // Sending session.join with an empty id used to be the behaviour, and the
    // server answered unknown-session, so the client was connected and silent.
    //
    // if/else, not an early exitWith: an empty exitWith block in the middle of a
    // function is a shape the preprocessor refuses, and the error is reported on
    // the line BEFORE it, which is the diag_log above.
    if (_sessionId == "") then {
        missionNamespace setVariable ["EEM_listening", true];
        // clientId goes in here too, and that is not decoration. The server
        // keys listening clients by clientId - there is no other handle on a
        // client that is in no session - and it only learns the id from a
        // message that carries one. A session.list without it leaves the peer
        // with a null clientId, and a listening client then cannot be seen,
        // cannot be named, and cannot be placed. Measured: the upgrade happened,
        // the messages arrived, and /admin/api/clients reported zero.
        private _q = [createHashMapFromArray [["v", 1], ["kind", "session.list"], ["clientId", _clientId], ["name", _name], ["caps", ["frag"]]]] call EEM_fnc_msgToJson;
        ["EEM", "send", [_q]] call EEM_fnc_extCall;
        diag_log text format ["[EEM] listening: connected as %1, not joined, waiting for a join.request", _clientId];
    } else {
        missionNamespace setVariable ["EEM_listening", false];
        // Join (request full state)
        // identityAttach adds the colour and, on a reconnect to the same
        // session, the resumeToken the server issued (a known clientId is
        // refused without it).
        private _jm = [_sessionId, "", "", (missionNamespace getVariable ["EEM_lastApplied", 0])] call EEM_fnc_joinMsg;
        [_jm, _sessionId] call EEM_fnc_identityAttach;
        ["EEM", "send", [([_jm] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    };
