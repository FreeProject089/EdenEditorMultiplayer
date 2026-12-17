    // Who may come in (0.7.0, docs/dev/protocol.md "lock-and-allow-list"): the session's lock, its
    // allow-list and the invites, on the game side. The server decides everything; this file asks,
    // keeps what it was told and says it in plain words.
    //   ["can"] call EEM_fnc_allow             ->  true when this member may manage the gates: in a
    //                                              session, host or admin, the server announces
    //                                              "lock" or "allowList"
    //   ["feat", name] call EEM_fnc_allow      ->  "can", and the server announces that one feature
    //   ["set", key, bool] call EEM_fnc_allow  ->  lobby.settings { locked | allowList }; true when sent
    //   ["send", kind, extra] call EEM_fnc_allow  ->  allow.get / add / remove / invite / revoke; true when sent
    //   ["addAll"] call EEM_fnc_allow          ->  one allow.add per other member here; how many were sent
    //   ["state", msg] / ["invite", msg]       ->  an allow.state / allow.invite answer kept (true) or not
    //   ["error", msg] call EEM_fnc_allow      ->  true when the refusal was a join's or one of ours,
    //                                              and was said
    //   ["gate", sid, settings]                ->  the session's locked / allowList from its settings
    //   ["shape", text] call EEM_fnc_allow     ->  true when text is exactly an invite's shape
    //   ["pend", text] call EEM_fnc_allow      ->  true when text is an invite (eeml_ + 64 hex), kept
    //                                              for the next join (fn_joinMsg)
    //   ["next"] call EEM_fnc_allow            ->  that invite, "" when none or too old
    //   ["joined"]                             ->  a join went in: the invite and the refusal are done
    //   ["rows"] / ["info"] / ["member"] / ["badge"] / ["tick"]  ->  for the dock (fn_dockRefresh)
    // An invite is a credential: it never reaches a log line (fn_log omits it by shape), it is held
    // in uiNamespace only until it is used or 10 minutes pass, and the one shown to a host goes away
    // after two minutes. A preview replaces missionNamespace (AGENTS.md 4.26): all of it lives in
    // uiNamespace.
    params [["_mode", "", [""]], ["_a1", ""], ["_a2", ""]];
    private _sid = call EEM_fnc_actSid;
    private _me = missionNamespace getVariable ["EEM_clientId", ""];
    private _on = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    private _roleHost = (_sid != "") && {((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid) || {(missionNamespace getVariable ["EEM_myRole", ""]) in ["host", "admin"]}};
    private _can = _on && {_roleHost} && {(["lock"] call EEM_fnc_srvFeature) || {["allowList"] call EEM_fnc_srvFeature}};
    // The invite's exact shape: eeml_ and 64 lowercase hex digits.
    private _shape = {
        params ["_t"];
        if (!(_t isEqualType "")) exitWith { false };
        private _hex = toArray (_t select [5]);
        ((count _t) == 69) && {(_t select [0, 5]) isEqualTo "eeml_"} && {(_hex findIf { !(((_x >= 48) && {_x <= 57}) || {(_x >= 97) && {_x <= 102}}) }) < 0}
    };
    private _send = {
        params ["_m"];
        ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
        uiNamespace setVariable ["EEM_allowAsk", [_m getOrDefault ["kind", ""], diag_tickTime, _m getOrDefault ["sessionId", ""]]];
    };
    private _gate = uiNamespace getVariable ["EEM_sessGate", []];
    if (!((_gate isEqualType []) && {(count _gate) == 3} && {(_gate select 0) isEqualTo _sid} && {_sid != ""})) then { _gate = [_sid, false, false]; };

    if (_mode == "can") exitWith { _can };
    if (_mode == "shape") exitWith { [_a1] call _shape };
    if (_mode == "feat") exitWith { _can && {[_a1] call EEM_fnc_srvFeature} };

    if (_mode == "set") exitWith {
        if (!(_a1 in ["locked", "allowList"])) exitWith { ["warn", "access", "setting not sent", ["why", "unknown setting", "key", _a1]] call EEM_fnc_log; false };
        if (!(_a2 isEqualType true)) exitWith { ["warn", "access", "setting not sent", ["why", "not a yes or no", "key", _a1]] call EEM_fnc_log; false };
        if (!(_can && {[(["allowList", "lock"] select (_a1 == "locked"))] call EEM_fnc_srvFeature})) exitWith {
            ["warn", "access", "setting not sent", ["why", "not host or admin, or the server does not offer it", "key", _a1]] call EEM_fnc_log;
            false
        };
        [createHashMapFromArray [
            ["v", 1], ["kind", "lobby.settings"], ["sessionId", _sid], ["clientId", _me],
            ["settings", createHashMapFromArray [[_a1, _a2]]]
        ]] call _send;
        ["info", "access", "setting asked", ["key", _a1, "value", _a2]] call EEM_fnc_log;
        true
    };

    if (_mode == "send") exitWith {
        if (!(_a1 in ["allow.get", "allow.add", "allow.remove", "allow.invite", "allow.revoke"])) exitWith { ["warn", "access", "frame not sent", ["why", "unknown kind", "kind", _a1]] call EEM_fnc_log; false };
        if (!(_can && {["allowList"] call EEM_fnc_srvFeature})) exitWith { ["warn", "access", "frame not sent", ["why", "not host or admin, or no allowList on this server", "kind", _a1]] call EEM_fnc_log; false };
        private _m = createHashMapFromArray [["v", 1], ["kind", _a1], ["sessionId", _sid]];
        if ((_a1 == "allow.add") && {!((_a2 isEqualType "") && {_a2 != ""})}) exitWith { ["warn", "access", "frame not sent", ["why", "no member", "kind", _a1]] call EEM_fnc_log; false };
        if ((_a1 == "allow.remove") && {!((_a2 isEqualType "") && {(_a2 select [0, 4]) isEqualTo "per_"})}) exitWith { ["warn", "access", "frame not sent", ["why", "not a person id", "kind", _a1]] call EEM_fnc_log; false };
        if (_a1 == "allow.add") then { _m set ["clientId", _a2]; };
        if (_a1 == "allow.remove") then { _m set ["personId", _a2]; };
        [_m] call _send;
        ["info", "access", "asked", ["kind", _a1]] call EEM_fnc_log;
        true
    };

    if (_mode == "addAll") exitWith {
        private _ids = [];
        {
            if ((_x isEqualType createHashMap) && {((_x getOrDefault ["clientId", ""]) isEqualType "")} && {(_x getOrDefault ["clientId", ""]) != ""} && {!((_x getOrDefault ["clientId", ""]) isEqualTo _me)}) then { _ids pushBackUnique (_x getOrDefault ["clientId", ""]); };
        } forEach (missionNamespace getVariable ["EEM_presenceCache", []]);
        private _n = 0;
        {
            if (["send", "allow.add", _x] call EEM_fnc_allow) then { _n = _n + 1; };
        } forEach _ids;
        // Each add is answered (allow.state, or not-verified for a member who proved no identity):
        // counted here, said once when the last answer is in (case "count" below).
        uiNamespace setVariable ["EEM_allowAddAll", [_n, 0, 0, diag_tickTime]];
        ["info", "access", "add everyone", ["members", _n]] call EEM_fnc_log;
        _n
    };

    // One answer of an "add everyone" run: [_isNotVerified]. True when it belonged to the run.
    if (_mode == "count") exitWith {
        private _aa = uiNamespace getVariable ["EEM_allowAddAll", []];
        if (!((_aa isEqualType []) && {(count _aa) == 4} && {(diag_tickTime - (_aa select 3)) < 20} && {((_aa select 1) + (_aa select 2)) < (_aa select 0)})) exitWith { false };
        if (_a1 isEqualTo true) then { _aa set [2, (_aa select 2) + 1]; } else { _aa set [1, (_aa select 1) + 1]; };
        uiNamespace setVariable ["EEM_allowAddAll", _aa];
        if (((_aa select 1) + (_aa select 2)) >= (_aa select 0)) then {
            uiNamespace setVariable ["EEM_allowAddAll", []];
            if ((_aa select 2) > 0) then {
                [(["dock.allow.addAllSome", _aa select 1, _aa select 2] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            } else {
                [(["dock.allow.addAllDone", _aa select 1] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
        };
        true
    };

    if (_mode == "state") exitWith {
        if (!(_a1 isEqualType createHashMap)) exitWith { false };
        private _ms = _a1 getOrDefault ["sessionId", ""];
        if ((!(_ms isEqualType "")) || {_ms == ""} || {!(_ms isEqualTo _sid)}) exitWith { ["warn", "access", "list not kept", ["why", "for another session"]] call EEM_fnc_log; false };
        private _pp = _a1 getOrDefault ["people", []];
        if (!(_pp isEqualType [])) then { _pp = []; };
        private _rows = [];
        private _pid = "";
        private _at = 0;
        private _pRow = createHashMap;
        private _hexOk = false;
        {
            _pRow = _x;
            if ((_pRow isEqualType createHashMap) && {(count _rows) < 500}) then {
                _pid = _pRow getOrDefault ["personId", ""];
                _at = _pRow getOrDefault ["addedAt", 0];
                if ((!(_at isEqualType 0)) || {!(finite _at)}) then { _at = 0; };
                // per_ and 16 hex digits: anything else is not a person this game can remove.
                _hexOk = (_pid isEqualType "") && {(count _pid) == 20} && {(_pid select [0, 4]) isEqualTo "per_"};
                if (_hexOk) then { _hexOk = ((toArray (_pid select [4])) findIf { !(((_x >= 48) && {_x <= 57}) || {(_x >= 97) && {_x <= 102}}) }) < 0; };
                if (_hexOk) then {
                    _rows pushBack [_pid, [_pRow getOrDefault ["name", ""], 48] call EEM_fnc_netText, [_pRow getOrDefault ["by", ""], 64] call EEM_fnc_netText, _at];
                };
            };
        } forEach _pp;
        private _inv = _a1 getOrDefault ["invites", 0];
        if ((!(_inv isEqualType 0)) || {!(finite _inv)} || {_inv < 0}) then { _inv = 0; };
        private _lk = (_a1 getOrDefault ["locked", false]) isEqualTo true;
        private _al = (_a1 getOrDefault ["allowList", false]) isEqualTo true;
        uiNamespace setVariable ["EEM_allowState", [_sid, _lk, _al, _rows, floor (_inv min 1000), diag_tickTime]];
        // The same two switches as lobby.state: whichever came last is the server's word.
        uiNamespace setVariable ["EEM_sessGate", [_sid, _lk, _al]];
        ["count", false] call EEM_fnc_allow;
        ["info", "access", "list", ["people", count _rows, "invites", _inv, "locked", _lk, "listOn", _al]] call EEM_fnc_log;
        true
    };

    if (_mode == "invite") exitWith {
        if (!(_a1 isEqualType createHashMap)) exitWith { false };
        private _ask = uiNamespace getVariable ["EEM_allowAsk", []];
        private _asked = (_ask isEqualType []) && {(count _ask) == 3} && {(_ask select 0) isEqualTo "allow.invite"} && {(diag_tickTime - (_ask select 1)) < 30};
        private _tok = _a1 getOrDefault ["invite", ""];
        if (!_asked) exitWith { ["warn", "access", "invite not kept", ["why", "this game did not ask for one"]] call EEM_fnc_log; false };
        if (!((_a1 getOrDefault ["sessionId", ""]) isEqualTo _sid)) exitWith { ["warn", "access", "invite not kept", ["why", "for another session"]] call EEM_fnc_log; false };
        if (!([_tok] call _shape)) exitWith { ["warn", "access", "invite not kept", ["why", "not an invite of the expected shape"]] call EEM_fnc_log; false };
        uiNamespace setVariable ["EEM_allowAsk", []];
        // The line a friend pastes in Join by invite: the usual invite (addresses, then the code or
        // the session), then the invite itself. The parser finds it by its shape, wherever it is.
        private _line = ["build", ["code", _sid] call EEM_fnc_dockInvite, _sid] call EEM_fnc_dockInvite;
        _line = trim (_line + " " + _tok);
        // Autotest window: nothing is copied (the clipboard belongs to the person at the PC).
        private _dryAt = missionNamespace getVariable ["EEM_atDrySendAt", -1];
        private _dry = (_dryAt isEqualType 0) && {_dryAt >= 0} && {(diag_tickTime - _dryAt) < 600};
        if (!_dry) then { copyToClipboard _line; };
        uiNamespace setVariable ["EEM_allowShown", [_line, diag_tickTime, _sid, _tok]];
        ["info", "access", "invite made", ["copied", !_dry]] call EEM_fnc_log;
        [(["dock.allow.invited"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        true
    };

    if (_mode == "error") exitWith {
        if (!(_a1 isEqualType createHashMap)) exitWith { false };
        private _code = _a1 getOrDefault ["code", ""];
        if (!(_code isEqualType "")) exitWith { false };
        private _joined = (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true;
        private _ja = missionNamespace getVariable ["EEM_joinAsk", []];
        private _joinWait = (!_joined) && {_ja isEqualType []} && {(count _ja) >= 2} && {(_ja select 1) isEqualType 0} && {(diag_tickTime - (_ja select 1)) < 30};
        private _ca = uiNamespace getVariable ["EEM_createAskedAt", -1000];
        if (!(_ca isEqualType 0)) then { _ca = -1000; };
        private _createWait = (!_joined) && {(diag_tickTime - _ca) < 30};
        // people-full: the invite was good, but the server keeps no room for one more person (its
        // owner clears some in the console's People view); rate-limited also covers wrong invites.
        private _jk = ["session-locked", "server-locked", "not-listed", "allow-full", "rate-limited", "people-full"] find _code;
        // A join or a create that was waiting for its answer: said where it was asked, and the wait
        // of Join by invite ends on it (fn_dockJoinInvite). The Rejoin record stays: a lock opens again.
        if ((_jk >= 0) && {_joinWait || {_createWait && {_code in ["server-locked", "not-listed"]}}}) exitWith {
            private _jkey = ["msg.join.sessionLocked", "msg.join.serverLocked", "msg.join.notListed", "msg.join.allowFull", "msg.join.rateLimited", "msg.join.peopleFull"] select _jk;
            private _txt = [_jkey] call EEM_fnc_tr;
            missionNamespace setVariable ["EEM_joinAsk", []];
            uiNamespace setVariable ["EEM_createAskedAt", -1000];
            uiNamespace setVariable ["EEM_inviteNext", []];
            uiNamespace setVariable ["EEM_joinRefused", [_code, _txt, diag_tickTime]];
            missionNamespace setVariable ["EEM_listening", true];
            ["warn", "access", "join refused", ["why", _code, "create", !_joinWait]] call EEM_fnc_log;
            [_txt, 2] call EEM_fnc_dockNote;
            // The main menu's EEM screen shows its own line too.
            if (!is3DEN) then { uiNamespace setVariable ["EEM_mmNote", _txt]; };
            true
        };
        private _ask = uiNamespace getVariable ["EEM_allowAsk", []];
        private _mine = (_ask isEqualType []) && {(count _ask) == 3} && {(diag_tickTime - (_ask select 1)) < 10};
        private _ek = ["lobby-denied", "not-verified", "unknown-client", "unknown-person", "allow-full", "rate-limited"] find _code;
        if ((_ek < 0) || {!_mine}) exitWith { false };
        ["warn", "access", "refused", ["why", _code, "kind", _ask select 0]] call EEM_fnc_log;
        // Inside an "add everyone" run the answers are counted and said once at the end.
        if ((_code in ["not-verified", "unknown-client"]) && {["count", true] call EEM_fnc_allow}) exitWith { true };
        private _ekey = ["dock.allow.err.denied", "dock.allow.err.notVerified", "dock.allow.err.unknownClient", "dock.allow.err.unknownPerson", "dock.allow.err.full", "dock.allow.err.rateLimited"] select _ek;
        [([_ekey] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        true
    };

    if (_mode == "gate") exitWith {
        if ((!(_a1 isEqualType "")) || {_a1 == ""} || {!(_a2 isEqualType createHashMap)}) exitWith { false };
        private _lk = _a2 getOrDefault ["locked", 0];
        private _al = _a2 getOrDefault ["allowList", 0];
        if ((!(_lk isEqualType true)) && {!(_al isEqualType true)}) exitWith { false };
        private _was = uiNamespace getVariable ["EEM_sessGate", []];
        // Said only on a change of a session already known here: joining a locked session is not news.
        private _known = (_was isEqualType []) && {(count _was) == 3} && {(_was select 0) isEqualTo _a1};
        if (!_known) then { _was = [_a1, false, false]; };
        if (!(_lk isEqualType true)) then { _lk = _was select 1; };
        if (!(_al isEqualType true)) then { _al = _was select 2; };
        uiNamespace setVariable ["EEM_sessGate", [_a1, _lk, _al]];
        if (!((_was select 1) isEqualTo _lk)) then {
            ["info", "access", "lock", ["on", _lk]] call EEM_fnc_log;
            if (hasInterface && {_known} && {_a1 isEqualTo _sid}) then { [([(["dock.allow.nowOpen", "dock.allow.nowLocked"] select _lk)] call EEM_fnc_tr), 0] call EEM_fnc_menuSay; };
        };
        if (!((_was select 2) isEqualTo _al)) then {
            ["info", "access", "list", ["on", _al]] call EEM_fnc_log;
            if (hasInterface && {_known} && {_a1 isEqualTo _sid}) then { [([(["dock.allow.nowListOff", "dock.allow.nowListOn"] select _al)] call EEM_fnc_tr), 0] call EEM_fnc_menuSay; };
        };
        true
    };

    if (_mode == "pend") exitWith {
        if (!([_a1] call _shape)) exitWith { false };
        uiNamespace setVariable ["EEM_inviteNext", [_a1, diag_tickTime]];
        ["info", "access", "invite ready", ["for", "the next join"]] call EEM_fnc_log;
        true
    };
    if (_mode == "next") exitWith {
        private _nx = uiNamespace getVariable ["EEM_inviteNext", []];
        if (!((_nx isEqualType []) && {(count _nx) == 2} && {(diag_tickTime - (_nx select 1)) < 600} && {[_nx select 0] call _shape})) exitWith { "" };
        _nx select 0
    };
    if (_mode == "joined") exitWith {
        uiNamespace setVariable ["EEM_inviteNext", []];
        uiNamespace setVariable ["EEM_joinRefused", []];
        true
    };

    // ---- the dock (fn_dockRefresh): plain text only (AGENTS.md 4.12), the server's words cleaned.
    private _st = uiNamespace getVariable ["EEM_allowState", []];
    if (!((_st isEqualType []) && {(count _st) == 6} && {(_st select 0) isEqualTo _sid} && {_sid != ""})) then { _st = [_sid, false, false, [], 0, -1000]; };
    if (_mode == "rows") exitWith {
        (_st select 3) apply { [(["dock.allow.row", _x select 1, _x select 2] call EEM_fnc_tr), [], _x select 0, 0] }
    };
    if (_mode == "info") exitWith {
        private _sh = uiNamespace getVariable ["EEM_allowShown", []];
        if ((_sh isEqualType []) && {(count _sh) == 4} && {(_sh select 2) isEqualTo _sid} && {(diag_tickTime - (_sh select 1)) < 120}) exitWith { ["dock.allow.shown", _sh select 0] call EEM_fnc_tr };
        if ((_sh isEqualType []) && {(count _sh) > 0}) then { uiNamespace setVariable ["EEM_allowShown", []]; };
        if (!(["feat", "allowList"] call EEM_fnc_allow)) exitWith { [(["dock.allow.infoOpen", "dock.allow.infoLocked"] select (_gate select 1))] call EEM_fnc_tr };
        private _t = ["dock.allow.infoCount", count (_st select 3), _st select 4] call EEM_fnc_tr;
        if (!(_gate select 2)) then { _t = _t + " " + (["dock.allow.infoListOff"] call EEM_fnc_tr); };
        _t
    };
    if (_mode == "member") exitWith {
        if (_can || {_sid == ""}) exitWith { "" };
        if ((_gate select 1) && {_gate select 2}) exitWith { ["dock.allow.memberBoth"] call EEM_fnc_tr };
        if (_gate select 1) exitWith { ["dock.allow.memberLocked"] call EEM_fnc_tr };
        if (_gate select 2) exitWith { ["dock.allow.memberList"] call EEM_fnc_tr };
        ""
    };
    // [locked, listOn] of this session, as the server last said.
    if (_mode == "gates") exitWith { [_gate select 1, _gate select 2] };
    if (_mode == "badge") exitWith {
        [["dock.allow.st.open", "dock.allow.st.locked", "dock.allow.st.list", "dock.allow.st.both"] select (([0, 1] select (_gate select 1)) + ([0, 2] select (_gate select 2)))] call EEM_fnc_tr
    };
    // The card is open: the list is asked when this session's is missing or a minute old, at most
    // once every 10 seconds.
    if (_mode == "tick") exitWith {
        if (!(["feat", "allowList"] call EEM_fnc_allow)) exitWith { false };
        private _ask = uiNamespace getVariable ["EEM_allowAsk", []];
        if ((_ask isEqualType []) && {(count _ask) == 3} && {(diag_tickTime - (_ask select 1)) < 10}) exitWith { false };
        if ((diag_tickTime - (_st select 5)) < 60) exitWith { false };
        ["send", "allow.get"] call EEM_fnc_allow
    };
    diag_log text format ["[EEM] allow: unknown mode %1, nothing done", _mode];
    false
