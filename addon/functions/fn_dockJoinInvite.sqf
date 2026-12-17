    // "Join by invite": the pasted invite line (or a bare code) -> right server, then the session.
    //   [text] call EEM_fnc_dockJoinInvite  ->  true when the flow started
    // Scheduled (uiSleep, AGENTS.md §4.27); one flow at a time. Each address of the invite is
    // tried in turn. The join is confirmed by EEM_joined, a refusal arrives as an error frame
    // that fn_dockTap and the terrain check report (§4.21). Every exit leaves a trace (§4.7).
    params [["_text", "", [""]]];
    private _inv = ["parse", _text] call EEM_fnc_dockInvite;
    if (!(_inv isEqualType createHashMap)) then { _inv = createHashMap; };
    private _urls = _inv getOrDefault ["urls", []];
    private _code = _inv getOrDefault ["code", ""];
    private _sid = _inv getOrDefault ["sid", ""];
    private _key = _inv getOrDefault ["invite", ""];
    // An invite alone names no session (the server finds the session by its id or code, then
    // checks the invite against its list): the session picked in the public list goes with it.
    if ((_key != "") && {_code == ""} && {_sid == ""}) then { _sid = [313887] call EEM_fnc_dockSel; };
    if ((_key != "") && {_code == ""} && {_sid == ""}) exitWith {
        [(["dock.join.inviteNeedSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        diag_log "[EEM] dockJoinInvite: an invite without a code or a session, and none picked in the list";
        false
    };
    if ((_code == "") && {_sid == ""}) exitWith {
        [(["dock.join.bad"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        diag_log text format ["[EEM] dockJoinInvite: no code or session in the pasted text (%1 address(es))", count _urls];
        false
    };
    if ((uiNamespace getVariable ["EEM_dockFlow", ""]) != "") exitWith {
        [(["dock.flow.busy"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        diag_log "[EEM] dockJoinInvite: a host or join flow is already running";
        false
    };
    if ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) exitWith {
        [(["dock.host.inSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        diag_log "[EEM] dockJoinInvite: already in a session, nothing joined";
        false
    };
    // Kept for the join frame (fn_joinMsg), whichever address of the invite answers.
    if (_key != "") then { ["pend", _key] call EEM_fnc_allow; };
    uiNamespace setVariable ["EEM_joinRefused", []];
    uiNamespace setVariable ["EEM_dockFlow", (["dock.join.sending"] call EEM_fnc_tr)];
    uiNamespace setVariable ["EEM_dockFlowAt", diag_tickTime];
    [_urls, _code, _sid] spawn {
        params ["_urls", "_code", "_sid"];
        private _fail = "";
        private _t0 = 0;
        private _r = createHashMap;
        private _cur = missionNamespace getVariable ["EEM_menuUrl", ""];
        // The saved address before this join: put back if no address of the invite answers.
        private _prev = profileNamespace getVariable ["EEM_serverUrl", ""];
        if (!(_prev isEqualType "")) then { _prev = ""; };
        private _on = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
        // Already on one of the invite's servers: no reconnect.
        private _need = (count _urls) > 0;
        if (_on && {_cur in _urls}) then { _need = false; };
        if (_need) then {
            _fail = ["dock.join.unreachable", _urls joinString " "] call EEM_fnc_tr;
            {
                if (_fail != "") then {
                    // The port is the invite's own (the host's real port), never a default.
                    uiNamespace setVariable ["EEM_dockFlow", (["dock.join.server", _x] call EEM_fnc_tr)];
                    _r = [createHashMapFromArray [["url", _x]]] call EEM_fnc_actServerSet;
                    if ((_r getOrDefault ["ok", false]) isEqualTo true) then {
                        if (([_x, 8] call EEM_fnc_dockReach) select 0) then { _fail = ""; };
                    } else {
                        diag_log text format ["[EEM] dockJoinInvite: address %1 refused: %2", _x, _r getOrDefault ["message", "?"]];
                    };
                    if (_fail != "") then { diag_log text format ["[EEM] dockJoinInvite: %1 did not answer", _x]; };
                };
            } forEach _urls;
        };
        if ((_fail == "") && {!((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true)}) then {
            // A bare code: the effective address, then the local servers (fn_dockUrlCandidates).
            private _cands = [([] call EEM_fnc_serverUrl), ""] call EEM_fnc_dockUrlCandidates;
            private _okC = false;
            {
                if (!_okC) then {
                    uiNamespace setVariable ["EEM_dockFlow", (["dock.host.connecting", _x] call EEM_fnc_tr)];
                    _okC = ([_x, 6] call EEM_fnc_dockReach) select 0;
                };
            } forEach _cands;
            if (!_okC) then { _fail = ["dock.join.unreachable", _cands joinString " "] call EEM_fnc_tr; };
        };
        if (_fail == "") then {
            uiNamespace setVariable ["EEM_dockFlow", (["dock.join.sending"] call EEM_fnc_tr)];
            missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
            _r = [_sid, _code, ""] call EEM_fnc_panelJoin;
            if (!((_r getOrDefault ["ok", false]) isEqualTo true)) then { _fail = _r getOrDefault ["msg", "join refused"]; };
        };
        private _said = false;
        if (_fail == "") then {
            _t0 = diag_tickTime;
            // A lock, a list or an invite that does not open ends the wait at once (fn_allow
            // "error" has already said why, in the footer and a toast): not a 15 s timeout.
            waitUntil { uiSleep 0.5; ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) || {(count (uiNamespace getVariable ["EEM_joinRefused", []])) == 3} || {(diag_tickTime - _t0) > 15} };
            private _jr = uiNamespace getVariable ["EEM_joinRefused", []];
            if ((_jr isEqualType []) && {(count _jr) == 3}) then { _fail = _jr select 1; _said = true; };
            if ((_fail == "") && {!((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)}) then { _fail = ["dock.flow.timeout", 15] call EEM_fnc_tr; };
        };
        if (_need && {!((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true)}) then {
            [createHashMapFromArray [["url", _prev]]] call EEM_fnc_actServerSet;
            diag_log text format ["[EEM] dockJoinInvite: no invite address answered, server address back to (%1)", _prev];
        };
        uiNamespace setVariable ["EEM_dockFlow", ""];
        if (_fail != "") exitWith {
            diag_log text format ["[EEM] dockJoinInvite: failed: %1", _fail];
            // A refusal was said when it came; the footer keeps it, no second toast.
            if (!_said) then { [_fail, 2] call EEM_fnc_dockNote; };
        };
        diag_log text format ["[EEM] dockJoinInvite: joined %1 on %2", call EEM_fnc_actSid, missionNamespace getVariable ["EEM_menuUrl", ""]];
        [(["dock.join.done"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        [0] call EEM_fnc_dockTab;
    };
    true
