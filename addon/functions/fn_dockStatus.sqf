    // The plain status of the dock and what to do next, in the player's language.
    //   [] call EEM_fnc_dockStatus  ->  [line, next, state]
    //   state: busy | off | down | connected | session | world
    // Read-only: fn_dockRefresh shows line in the status row and next on the Session page.
    private _on = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    private _ws = (missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo true;
    private _sid = call EEM_fnc_actSid;
    private _url = missionNamespace getVariable ["EEM_menuUrl", "-"];
    private _flow = uiNamespace getVariable ["EEM_dockFlow", ""];
    private _line = ["dock.st.offline"] call EEM_fnc_tr;
    private _next = ["dock.next.offline"] call EEM_fnc_tr;
    private _state = "off";
    if (!(_url isEqualType "")) then { _url = "-"; };
    if (!(_flow isEqualType "")) then { _flow = ""; };
    // A flow whose script died (error, preview) would grey Host / Join for good: expire it.
    if ((_flow != "") && {(diag_tickTime - (uiNamespace getVariable ["EEM_dockFlowAt", 0])) > 120}) then {
        diag_log text format ["[EEM] dockStatus: flow (%1) still set after 120 s, cleared", _flow];
        uiNamespace setVariable ["EEM_dockFlow", ""];
        _flow = "";
    };
    // Offline after a failed attempt: name the address that was really tried (fn_dockReach).
    private _lt = uiNamespace getVariable ["EEM_dockLastTry", []];
    if ((!_on) && {_lt isEqualType []} && {(count _lt) == 2} && {(_lt select 1) isEqualType ""} && {(_lt select 1) != ""}) then {
        _line = ["dock.st.unreachable", _lt select 0] call EEM_fnc_tr;
        _next = ["dock.next.unreachable"] call EEM_fnc_tr;
    };
    if (_on && {!_ws}) then {
        _line = ["dock.st.down", _url] call EEM_fnc_tr;
        _next = ["dock.next.down"] call EEM_fnc_tr;
        _state = "down";
    };
    if (_on && {_ws} && {_sid == ""}) then {
        _line = ["dock.st.connected", _url] call EEM_fnc_tr;
        _next = ["dock.next.connected"] call EEM_fnc_tr;
        _state = "connected";
    };
    if (_on && {_ws} && {_sid != ""}) then {
        private _title = missionNamespace getVariable ["EEM_sessionTitle", ""];
        // The title, never the raw session id (sess_...): a session without one says so.
        if ((!(_title isEqualType "")) || {_title == ""}) then { _title = ["dock.st.untitled"] call EEM_fnc_tr; };
        if ((count _title) > 24) then { _title = (_title select [0, 23]) + "."; };
        private _host = (missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid;
        private _role = ["dock.role.member"] call EEM_fnc_tr;
        if (_host) then { _role = ["dock.role.host"] call EEM_fnc_tr; };
        // The presence frame includes me; before the first frame I am still here.
        private _n = count (missionNamespace getVariable ["EEM_presenceCache", []]);
        if (_n < 1) then { _n = 1; };
        private _q = count (missionNamespace getVariable ["EEM_applyQueue", []]);
        private _sync = ["dock.sync.ok"] call EEM_fnc_tr;
        if (_q > 0) then { _sync = ["dock.sync.busy", _q] call EEM_fnc_tr; };
        _line = ["dock.st.session", _title, _role, _n, _sync] call EEM_fnc_tr;
        _next = ["dock.next.sessionMember"] call EEM_fnc_tr;
        if (_host) then { _next = ["dock.next.sessionHost"] call EEM_fnc_tr; };
        _state = "session";
        // What blocks the session comes first: the mission, then its files.
        private _mf = missionNamespace getVariable ["EEM_mfStatus", ""];
        if ((_mf isEqualType "") && {(_mf select [0, 12]) == "waiting-save"}) then { _next = ["dock.next.saveFiles"] call EEM_fnc_tr; };
        if ((missionNamespace getVariable ["EEM_missionChanged", ""]) in ["new", "load"]) then { _next = ["dock.next.missionChanged"] call EEM_fnc_tr; };
    };
    // The host left (fn_hostGone): the mission is on this PC, hosting it again is the next step.
    private _hg = uiNamespace getVariable ["EEM_hostGone", ""];
    if ((_sid == "") && {_hg isEqualType ""} && {_hg != ""}) then { _next = ["dock.next.hostGone", _hg] call EEM_fnc_tr; };
    // A refused join, a detached session or a session that moved to another terrain.
    private _ref = missionNamespace getVariable ["EEM_worldRefusal", createHashMap];
    private _warn = missionNamespace getVariable ["EEM_worldWarn", createHashMap];
    private _wl = "";
    if ((_ref isEqualType createHashMap) && {(count _ref) > 0}) then { _wl = _ref getOrDefault ["world", ""]; };
    if ((_warn isEqualType createHashMap) && {(count _warn) > 0}) then { _wl = _warn getOrDefault ["world", ""]; };
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) then { _wl = missionNamespace getVariable ["EEM_detachedWorld", "?"]; };
    if ((_wl isEqualType "") && {_wl != ""}) then {
        _line = ["dock.st.wrongWorld", _wl] call EEM_fnc_tr;
        _next = ["dock.next.wrongWorld"] call EEM_fnc_tr;
        private _msg = "";
        if (_ref isEqualType createHashMap) then { _msg = _ref getOrDefault ["message", ""]; };
        if ((_warn isEqualType createHashMap) && {(count _warn) > 0}) then { _msg = _warn getOrDefault ["message", ""]; };
        if ((_msg isEqualTo "") && {(missionNamespace getVariable ["EEM_detached", false]) isEqualTo true}) then { _msg = missionNamespace getVariable ["EEM_worldNote", ""]; };
        if ((_msg isEqualType "") && {_msg != ""}) then { _next = _msg + " " + _next; };
        _state = "world";
    };
    // The extension did not load (BattlEye, or the DLL is missing): nothing above can work.
    private _xb = [missionNamespace getVariable ["EEM_extState", "unknown"]] call EEM_fnc_extBlocked;
    if ((!_on) && {(count _xb) == 2}) then {
        _line = [(_xb select 0)] call EEM_fnc_tr;
        _next = [(_xb select 1)] call EEM_fnc_tr;
        _state = "off";
    };
    // A host or join flow in progress says what it is doing.
    if (_flow != "") then {
        _line = _flow;
        _state = "busy";
    };
    [_line, _next, _state]
