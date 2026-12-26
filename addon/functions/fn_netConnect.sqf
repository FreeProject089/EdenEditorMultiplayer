    // Open the transport to the server and join a session, or listen when the session id is empty.
    //   [url, sessionId, clientId, name, reuse] call EEM_fnc_netConnect
    params ["_url", "_sessionId", "_clientId", "_name", ["_reuse", false]];
    // With _reuse, a socket that is up or reconnecting is kept and only the join is sent:
    // a connect would close a socket that is still in the session (AGENTS.md §4.26).
    private _keep = "";
    if (_reuse isEqualTo true) then {
        _keep = [] call EEM_fnc_previewExtState;
        if (!(_keep in ["up", "down"])) then { _keep = ""; };
    };
    ["drop", "a new connection"] call EEM_fnc_seatProof;
    // Never connect as "default" and never without a clientId: see fn_connectArgs.
    private _ca = [_sessionId, _clientId] call EEM_fnc_connectArgs;
    _sessionId = _ca select 0;
    _clientId = _ca select 1;
    // A different session starts from a clean state; the same session keeps it so the
    // join can resume from lastApplied.
    private _prevSession = missionNamespace getVariable ["EEM_sessionId", ""];
    if ((_prevSession != "") && {(_prevSession != _sessionId)}) then {
        ["session"] call EEM_fnc_resetSessionState;
    };
    // Nothing is captured and no presence is sent until the server answers the join.
    missionNamespace setVariable ["EEM_joined", false];
    // Prefer the display name chosen in the panel over the bare profile name.
    if ((_name == "") || {_name == profileName}) then { _name = call EEM_fnc_myName; };
    missionNamespace setVariable ["EEM_sessionId", _sessionId];
    // The server address half of the code-consent key (fn_codeConsent); uiNamespace survives a preview.
    if (_url isEqualType "") then { uiNamespace setVariable ["EEM_connUrl", _url]; };
    missionNamespace setVariable ["EEM_clientId", _clientId];
    // A connect with a session id joins it: its refusal (unknown-session, banned) is a join answer.
    if ((_sessionId isEqualType "") && {_sessionId != ""}) then { missionNamespace setVariable ["EEM_joinAsk", [_sessionId, diag_tickTime]]; };
    // Assume the socket is coming up until fn_extWsState (polled at 1 Hz) says otherwise.
    missionNamespace setVariable ["EEM_wsUp", true];
    missionNamespace setVariable ["EEM_wsConfirmed", false];
    missionNamespace setVariable ["EEM_wsStateAt", -10];
    missionNamespace setVariable ["EEM_wsErr", ""];
    private _res = ["ok", 0, 0];
    if (_keep == "") then {
        // "hold": the join waits for the server's proof (fn_joinSend, below), so the extension must not
        // send one of its own meanwhile.
        private _first = ["", "hold"] select (["will", _sessionId] call EEM_fnc_seatProof);
        _res = "EEM" callExtension ["connect", [_url, _sessionId, _clientId, _name, _first]];
    } else {
        ["info", "transport", "kept", ["socket", _keep, "sid", _sessionId]] call EEM_fnc_log;
    };
    // An extension that did not load (["",-1,403] is the BattlEye block) makes everything
    // below useless: say why and stop. There is no retry; the user presses Connect again.
    private _es = [_res] call EEM_fnc_extState;
    if (_es != "ok") exitWith {
        missionNamespace setVariable ["EEM_connected", false];
        ["error", "transport", "not started", ["ext", _es, "res", _res]] call EEM_fnc_log;
        [(["panel.msg.extBlocked"] call EEM_fnc_tr), 2] call EEM_fnc_menuSay;
        false
    };
    // connect() clears the extension's resume token. Hand back the stored one for this
    // (session, clientId) so a rejoin after a dropped socket presents it. Never logged.
    private _tkm = createHashMap;
    [_tkm, _sessionId] call EEM_fnc_identityAttach;
    private _tk = _tkm getOrDefault ["resumeToken", ""];
    if (_tk != "") then { ["EEM", "resume", [_tk]] call EEM_fnc_extCall; };
    // The array form returns [result, returnCode, errorCode]; a non-empty result with
    // rc != 0 is still a failure.
    private _rc = -99;
    if ((_res isEqualType []) && {(count _res) > 1}) then { _rc = _res select 1; };
    if (!(_rc isEqualType 0)) then { _rc = -99; };
    missionNamespace setVariable ["EEM_connected", (_rc == 0)];
    [(["warn", "info"] select (_rc == 0)), "transport", "connect", ["rc", _rc, "res", _res]] call EEM_fnc_log;
    // Version handshake (docs/dev/protocol.md): the server compares eemVersion with its own rules.
    private _eemVer = "";
    private _leaf = configFile >> "CfgPatches" >> "EEM" >> "versionStr";
    // A config entry stringifies to its path, not its value: getText is required.
    private _v = getText _leaf;
    ["info", "transport", "version probe", ["entry", _leaf, "value", _v]] call EEM_fnc_log;
    if (!isNil "_v") then {
        if ((_v isEqualType "") && {_v != ""}) then { _eemVer = _v; };
    };
    if (_eemVer == "") then { _eemVer = "0.0.0"; };
    private _armaVer = "0.0.0";
    if ((productVersion isEqualType "") && {productVersion != ""}) then { _armaVer = productVersion; };
    missionNamespace setVariable ["EEM_eemVersion", _eemVer];
    missionNamespace setVariable ["EEM_armaVersion", _armaVer];
    ["info", "transport", "version handshake", ["eem", _eemVer, "arma", _armaVer]] call EEM_fnc_log;

    // Listen mode: an empty sessionId means connected but in no session, waiting for a
    // join.request; a session.join with an empty id would be refused as unknown-session.
    // if/else rather than an early exitWith: the preprocessor refuses that shape here (AGENTS.md §4.15).
    if (_sessionId == "") then {
        missionNamespace setVariable ["EEM_listening", true];
        // The server keys listening clients by clientId and learns it only from a message
        // that carries it, so session.list must include it.
        private _q = [createHashMapFromArray [["v", 1], ["kind", "session.list"], ["clientId", _clientId], ["name", _name], ["caps", ["frag"]]]] call EEM_fnc_msgToJson;
        ["EEM", "send", [_q]] call EEM_fnc_extCall;
        ["info", "transport", "listening", ["cid", _clientId, "then", "waiting for a join.request"]] call EEM_fnc_log;
    } else {
        missionNamespace setVariable ["EEM_listening", false];
        // joinSend adds the colour and, on a reconnect, the resume token: the server refuses a
        // known clientId without it.
        private _jm = [_sessionId, "", "", (missionNamespace getVariable ["EEM_lastApplied", 0])] call EEM_fnc_joinMsg;
        [_jm, _sessionId] call EEM_fnc_joinSend;
    };
