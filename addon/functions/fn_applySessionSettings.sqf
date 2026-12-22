    // Applies the code gate from the session settings the server sends.
    //   [msg] call EEM_fnc_applySessionSettings  ->  bool (true = the message carried allowInit)
    // The host's `allowInit` setting says whether the session SHARES scripts (EEM_allowInitServer);
    // EEM_allowInit, honoured by fn_attrAllowed, fn_extWrite and fn_genWrite, is that AND this PC's
    // consent (fn_codeConsent). A message without the field changes nothing.
    // Security: with the gate on, SQF from any member (init, trigger and waypoint code,
    // modules) runs on every machine that previews the mission, so every change is
    // announced in the chat and the RPT.
    params [["_m", createHashMap, [createHashMap]]];
    private _kind = _m getOrDefault ["kind", ""];
    private _s = createHashMap;
    if (_kind == "session.state") then {
        private _ss = _m getOrDefault ["session", createHashMap];
        if (_ss isEqualType createHashMap) then { _s = _ss getOrDefault ["settings", createHashMap]; };
    } else {
        _s = _m getOrDefault ["settings", createHashMap];
    };
    if (!(_s isEqualType createHashMap)) exitWith { false };
    // Public or private, for the session card and the invite (fn_dockInvite "vis").
    private _vis = _s getOrDefault ["visibility", ""];
    if ((_vis isEqualType "") && {_vis in ["public", "private"]}) then {
        private _was = missionNamespace getVariable ["EEM_sessVis", []];
        private _vsid = _m getOrDefault ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
        missionNamespace setVariable ["EEM_sessVis", [_vsid, _vis]];
        // A switch of the running session (the host's Make it private / public): said to everyone.
        if ((_was isEqualType []) && {(count _was) == 2} && {(_was select 0) isEqualTo _vsid} && {!((_was select 1) isEqualTo _vis)} && {hasInterface}) then {
            [([(["dock.vis.nowPub", "dock.vis.nowPriv"] select (_vis == "private"))] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        };
    };
    // The session's name, when the host or an admin renames it (lobby.settings title, fn_sessTitleSet):
    // the status line, the Rejoin record and the app (fn_hostingState pushes hosting.session on a
    // change) all read EEM_sessionTitle. session.state sets it at join time (fn_lastSessionNote).
    private _ttl = _s getOrDefault ["title", 0];
    private _tsid = _m getOrDefault ["sessionId", ""];
    if ((_kind == "lobby.state") && {_ttl isEqualType ""} && {_tsid isEqualTo (call EEM_fnc_actSid)} && {_tsid isNotEqualTo ""}) then {
        _ttl = [_ttl, 64] call EEM_fnc_netText;   // controls, bidi and zero-width removed, 64 at most
        private _tWas = missionNamespace getVariable ["EEM_sessionTitle", ""];
        if (!(_ttl isEqualTo _tWas)) then {
            missionNamespace setVariable ["EEM_sessionTitle", _ttl];
            private _lsr = profileNamespace getVariable ["EEM_lastSession", []];
            if ((_lsr isEqualType []) && {(count _lsr) == 4} && {(_lsr select 1) isEqualTo _tsid}) then { _lsr set [2, _ttl]; profileNamespace setVariable ["EEM_lastSession", _lsr]; };
            ["info", "session", "renamed", ["chars", count _ttl]] call EEM_fnc_log;
            if (hasInterface && {_ttl != ""}) then { [(["dock.title.now", _ttl] call EEM_fnc_tr), 0] call EEM_fnc_menuSay; };
        };
    };
    // The lock and the allow-list (0.7.0): the dock's switches show these, never the click (fn_allow).
    private _gsid = _m getOrDefault ["sessionId", ""];
    if ((!(_gsid isEqualType "")) || {_gsid == ""}) then { _gsid = call EEM_fnc_actSid; };
    ["gate", _gsid, _s] call EEM_fnc_allow;
    // Whether editors may restore a version: the Versions card offers it or says who can.
    ["learn", _gsid, _s] call EEM_fnc_restoreRight;
    // Mod-code policy of the compatibility sheets (fn_compatAllowed): "off", "reviewed", "all".
    private _cc = _s getOrDefault ["compatCode", ""];
    if ((_cc isEqualType "") && {_cc in ["off", "reviewed", "all"]} && {!(_cc isEqualTo (missionNamespace getVariable ["EEM_compatCode", ""]))}) then {
        missionNamespace setVariable ["EEM_compatCode", _cc];
        ["info", "compat", "session policy", ["policy", _cc]] call EEM_fnc_log;
        if (is3DEN && {_cc == "all"}) then { systemChat (["msg.compatCodeAll"] call EEM_fnc_tr); };
        // The dock's mod list shows "allowed" under this policy: rebuild it.
        if (is3DEN) then { call EEM_fnc_compatList; };
    };
    private _ai = _s getOrDefault ["allowInit", nil];
    if (isNil "_ai") exitWith { false };
    if (!(_ai isEqualType true)) exitWith { false };
    // The server's flag only shares scripts; this PC's consent decides whether they run here (fn_codeConsent,
    // the only writer of EEM_allowInit). Applied on every message: the extension's consent is cleared on connect.
    private _was = missionNamespace getVariable ["EEM_allowInitServer", false];
    private _known = missionNamespace getVariable ["EEM_allowInitKnown", false];
    missionNamespace setVariable ["EEM_allowInitServer", _ai];
    missionNamespace setVariable ["EEM_allowInitKnown", true];
    ["apply"] call EEM_fnc_codeConsent;
    if ((_ai isEqualTo _was) && {_known}) exitWith { ["ask"] call EEM_fnc_codeConsent; true };
    if (_ai) then {
        ["info", "session", "code sync", ["state", "on", "accepted", ["get"] call EEM_fnc_codeConsent]] call EEM_fnc_log;
        if (is3DEN) then {
            systemChat (["msg.codeSyncOn"] call EEM_fnc_tr);
        };
        // Switched on mid-session: send the init text already held (only when this PC accepted).
        if (_known && {!_was} && {(missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true}) then { [] call EEM_fnc_codeSweep; };
        ["ask"] call EEM_fnc_codeConsent;
    } else {
        ["info", "session", "code sync", ["state", "off"]] call EEM_fnc_log;
        if (is3DEN && {_known}) then {
            systemChat (["msg.codeSyncOff"] call EEM_fnc_tr);
        };
        // First word of the session: say it once, to the host with where to turn it on and
        // to a member that the host can (two-PC run: nobody knew init was gated).
        if (is3DEN && {!_known}) then {
            if ((missionNamespace getVariable ["EEM_myRole", ""]) isEqualTo "host") then {
                systemChat (["msg.codeSyncOffHost"] call EEM_fnc_tr);
            } else {
                systemChat (["msg.codeSyncOffMember"] call EEM_fnc_tr);
            };
        };
    };
    // State for the UI (read only): uiNamespace EEM_codeSyncInfo, see fn_codeSyncInfo.
    uiNamespace setVariable ["EEM_codeSyncInfo", call EEM_fnc_codeSyncInfo];
    true
