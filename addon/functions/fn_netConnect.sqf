    params ["_url", "_sessionId", "_clientId", "_name"];
    missionNamespace setVariable ["EEM_sessionId", _sessionId];
    missionNamespace setVariable ["EEM_clientId", _clientId];
    private _res = "EEM" callExtension ["connect", [_url, _sessionId, _clientId, _name]];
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
        private _q = [createHashMapFromArray [["v", 1], ["kind", "session.list"], ["clientId", _clientId], ["name", _name]]] call EEM_fnc_msgToJson;
        ["EEM", "send", [_q]] call EEM_fnc_extCall;
        diag_log text format ["[EEM] listening: connected as %1, not joined, waiting for a join.request", _clientId];
    } else {
        missionNamespace setVariable ["EEM_listening", false];
        // Join (request full state)
        ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "session.join"], ["sessionId", _sessionId], ["clientId", _clientId], ["name", _name], ["eemVersion", _eemVer], ["armaVersion", _armaVer], ["since", missionNamespace getVariable ["EEM_lastApplied", 0]]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    };
