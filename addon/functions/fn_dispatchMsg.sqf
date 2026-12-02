    // Route one decoded server message to its handler.
    //   [message hashmap] call EEM_fnc_dispatchMsg
    params ["_m"];
    if (!(_m isEqualType createHashMap)) exitWith { diag_log text format ["[EEM] dispatchMsg: dropped a %1, not a message map", typeName _m]; false };
    private _kind = _m getOrDefault ["kind", ""];
    // The terrain check comes first: a session on another terrain must leave no trace,
    // not even a session id stored by resumeStore or panelTap below.
    private _refused = false;
    private _detSt = false;
    if (_kind == "session.state") then {
        private _wc = [_m] call EEM_fnc_worldCheck;
        // Detached (we asked for it on another terrain): no refusal, nothing applied.
        _detSt = ((_m getOrDefault ["detached", false]) isEqualTo true);
        if ((!(_wc getOrDefault ["ok", true])) && {!_detSt}) then {
            _refused = true;
            [_m, _wc] call EEM_fnc_worldRefuse;
        } else {
            missionNamespace setVariable ["EEM_refusedSid", ""];
            if (!_detSt) then { missionNamespace setVariable ["EEM_detached", false]; };
        };
    };
    if (_refused) exitWith { false };
    // The resume secret arrives on these two handshake frames only; never logged.
    if ((_kind == "session.state") || {_kind == "session.created"}) then { [_m] call EEM_fnc_resumeStore; };
    // The panel observes every message; panelTap is optional and must stay cheap.
    if (!isNil "EEM_fnc_panelTap") then { [_m] call EEM_fnc_panelTap; };
    // Session settings (the allowInit code gate) apply before any op of the same frame.
    if (_kind in ["session.state", "session.created", "lobby.state"]) then { [_m] call EEM_fnc_applySessionSettings; };
    if (_kind == "session.state") then { [_m] call EEM_fnc_lastSessionNote; };
    switch (_kind) do {
        case "op.broadcast": {
            private _op = _m getOrDefault ["op", nil];
            // Drop frames still in flight from a session this client refused or left.
            private _stale = false;
            if (!isNil "_op") then {
                if (_op isEqualType createHashMap) then {
                    private _rsid = missionNamespace getVariable ["EEM_refusedSid", ""];
                    if ((_rsid != "") && {((_op getOrDefault ["sessionId", ""]) isEqualTo _rsid)}) then { _stale = true; };
                };
            };
            if (_stale) then {
                diag_log "[EEM] op.broadcast dropped: it belongs to a session this client refused";
            };
            // Remember who did what, for the coalesced toast (own ops skipped inside).
            if ((!isNil "_op") && {!_stale}) then { [_op, (_m getOrDefault ["by", createHashMap])] call EEM_fnc_activityNote; };
            if ((!isNil "_op") && {!_stale}) then {
                private _box = missionNamespace getVariable ["EEM_inbox", []];
                _box pushBack _op;
                // Bounded. Clearing breaks the revision sequence, so ask for a resync.
                if ((count _box) > 5000) then {
                    diag_log text format ["[EEM] inbox overflow (%1 ops), cleared; a resync will refill it", count _box];
                    _box = [];
                    [] call EEM_fnc_requestSync;
                };
                missionNamespace setVariable ["EEM_inbox", _box];
            };
        };
        // The browser put this client into a session (listen mode, fn_netConnect), so the
        // join needs no gesture in Eden. Only a request with via = "server" is obeyed:
        // a relayed or replayed one must not move a client between sessions.
        case "join.request": {
            private _via = _m getOrDefault ["via", ""];
            // Outside Eden the ops would have nowhere to go: stay listening.
            if (!is3DEN) then { _via = "no-eden"; };
            if (_via isEqualTo "server") then {
                private _sid = _m getOrDefault ["sessionId", ""];
                private _cd = _m getOrDefault ["code", ""];
                if (_sid isEqualType "") then {
                    if (_sid != "") then {
                        // A different session starts clean: an old watermark would make
                        // its ops look stale. The same session is a reconnect: keep the
                        // watermark, baseline and identity maps so the join carries since.
                        private _curSid = missionNamespace getVariable ["EEM_sessionId", ""];
                        if (_curSid != _sid) then { ["session"] call EEM_fnc_resetSessionState; };
                        missionNamespace setVariable ["EEM_joined", false];
                        missionNamespace setVariable ["EEM_sessionId", _sid];
                        private _jm = [_sid, _cd, "", missionNamespace getVariable ["EEM_lastApplied", 0]] call EEM_fnc_joinMsg;
                        [_jm, _sid] call EEM_fnc_identityAttach;
                        private _body = [_jm] call EEM_fnc_msgToJson;
                        ["EEM", "send", [_body]] call EEM_fnc_extCall;
                        missionNamespace setVariable ["EEM_listening", false];
                        diag_log text format ["[EEM] join.request: joining %1", _sid];
                    } else {
                        diag_log "[EEM] join.request: no sessionId, ignored";
                    };
                };
            } else {
                diag_log text format ["[EEM] join.request: via=%1 is not the server, ignored", _via];
            };
        };
        // Logged, not shown in Eden: the browser asked, so the browser shows the answer.
        case "join.refused": {
            private _code2 = _m getOrDefault ["code", "?"];
            diag_log text format ["[EEM] join refused: %1", _code2];
        };
        case "session.state";
        case "snapshot.state": {
            if (_detSt) then { [_m] call EEM_fnc_detachedEnter; } else { [_m] call EEM_fnc_onSessionState; };
            // Bind the saved mission folder once the server has accepted us.
            if ((_kind == "session.state") && {!_detSt}) then { [_m] call EEM_fnc_mfileOnJoin; };
        };
        case "presence.state": { [_m getOrDefault ["clients", []]] call EEM_fnc_onPresenceState; };
        case "live.state": { [_m] call EEM_fnc_onLiveState; };
        case "ping.state": { [_m] call EEM_fnc_onPingState; };
        case "lock.state": { [_m getOrDefault ["locks", []]] call EEM_fnc_onLockState; };
        case "op.ack": {};
        case "sync.ok": {
            missionNamespace setVariable ["EEM_lastVerifyOk", _m getOrDefault ["revision", 0]];
            // fn_syncWatch: in sync, next check in 60 s and only when something changed.
            missionNamespace setVariable ["EEM_syncLastOk", true];
            missionNamespace setVariable ["EEM_syncVerifyIval", 60];
            diag_log text format ["[EEM] verify ok rev=%1", _m getOrDefault ["revision", 0]];
        };
        case "sync.mismatch": {
            // Diverged: keep editing, never wipe a live scenario. The heal runs by itself
            // (fn_syncWatch verifies again: 15 s, doubling to 240 s while it repeats), so the chat
            // line is shown at most every 5 min.
            if ((diag_tickTime - (missionNamespace getVariable ["EEM_desyncSaidAt", -1000])) > 300) then {
                missionNamespace setVariable ["EEM_desyncSaidAt", diag_tickTime];
                systemChat ("[EEM] " + (["msg.desync"] call EEM_fnc_tr));
            };
            private _wasOk = (missionNamespace getVariable ["EEM_syncLastOk", false]) isEqualTo true;
            private _iv = missionNamespace getVariable ["EEM_syncVerifyIval", 15];
            if (!(_iv isEqualType 0)) then { _iv = 15; };
            if (_wasOk) then { _iv = 15; } else { _iv = (_iv * 2) min 240; };
            missionNamespace setVariable ["EEM_syncVerifyIval", _iv];
            missionNamespace setVariable ["EEM_syncLastOk", false];
            diag_log text format ["[EEM] mismatch rev=%1 expected=%2", _m getOrDefault ["revision", -1], _m getOrDefault ["expected", "?"]];
            missionNamespace setVariable ["EEM_desyncAt", diag_tickTime];
            // Repair only the entities that differ.
            [] call EEM_fnc_healStart;
        };
        // Mission replace (docs/PROTOCOL.md): another mission became the session's mission.
        case "mission.replaced": { [_m] call EEM_fnc_onMissionReplaced; };
        case "sync.digests.page": { [_m] call EEM_fnc_healOnDigests; };
        case "sync.entities.page": { [_m] call EEM_fnc_healOnEntities; };
        case "sync.full.state": { [_m] call EEM_fnc_resyncRecv; };
        case "lock.warning";
        case "op.rejected": { [_m] call EEM_fnc_lockWarn; };
        case "op.overridden": { [_m] call EEM_fnc_onOverridden; };
        case "snapshot.saved": {
            private _cache = missionNamespace getVariable ["EEM_snapshots", []];
            _cache pushBack [_m getOrDefault ["revision", 0], _m getOrDefault ["label", ""], _m getOrDefault ["digest", ""], _m getOrDefault ["byName", ""], _m getOrDefault ["at", ""], _m getOrDefault ["id", ""]];
            if ((count _cache) > 10) then { _cache = _cache select [(count _cache) - 10, 10]; };
            missionNamespace setVariable ["EEM_snapshots", _cache];
            systemChat (["msg.snapshotSaved", _m getOrDefault ["revision", 0], _m getOrDefault ["label", ""]] call EEM_fnc_tr);
            // A version on the server is also a moment to refresh the copy on this PC.
            ["version"] call EEM_fnc_localCopyRun;
        };
        case "session.closed": {
            // The host left or closed the session (0.6.0, no handoff): a member saves the copy on
            // this PC, is told where it is and that anyone can host it again (fn_hostGone).
            private _hgSid = missionNamespace getVariable ["EEM_sessionId", ""];
            private _cSid = _m getOrDefault ["sessionId", ""];
            private _hgRsn = _m getOrDefault ["reason", ""];
            if ((_cSid isEqualType "") && {_cSid != ""} && {!(_cSid isEqualTo _hgSid)}) then {
                diag_log text format ["[EEM] session.closed: %1 is not this session (%2), ignored", _cSid, _hgSid];
            } else {
                private _hg = ["closed", (uiNamespace getVariable ["EEM_serverEmbedded", false]) isEqualTo true, (missionNamespace getVariable ["EEM_myRole", ""]) isEqualTo "host", (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true, 0, (uiNamespace getVariable ["EEM_hostGoneSid", ""]) isEqualTo _hgSid, _hgRsn] call EEM_fnc_hostGoneDecide;
                diag_log text format ["[EEM] session.closed: %1 (reason %2, kept %3): %4", _cSid, _hgRsn, _m getOrDefault ["kept", false], _hg];
                if (_hg select 0) then { ["closed", (_hg select 1)] call EEM_fnc_hostGone; } else { ["closed"] call EEM_fnc_localCopyRun; };
            };
        };
        case "snapshot.list": {
            // Normalize to [revision, label, digest] rows (same as .saved).
            private _norm = [];
            {
                if (_x isEqualType createHashMap) then {
                    _norm pushBack [_x getOrDefault ["revision", 0], _x getOrDefault ["label", ""], _x getOrDefault ["digest", ""], _x getOrDefault ["byName", ""], _x getOrDefault ["at", ""], _x getOrDefault ["id", ""]];
                };
            } forEach (_m getOrDefault ["snapshots", []]);
            missionNamespace setVariable ["EEM_snapshots", _norm];
            diag_log text format ["[EEM] snapshots: %1", _norm];
            systemChat (["msg.snapshotsKnown", count _norm] call EEM_fnc_tr);
        };
        case "session.created": {
            // An older server omits `ok`; only an explicit false is a refusal.
            private _ok = !((_m getOrDefault ["ok", true]) isEqualTo false);
            // fn_panelTap records the session and fn_dockTap shows the invite code; this only
            // logs and notifies. A refused create is not announced as "in session".
            private _sc = _m getOrDefault ["sessionId", "?"];
            diag_log text format ["[EEM] session.created ok=%1 sid=%2 detail=%3", _ok, _sc, _m getOrDefault ["detail", ""]];
            if (_ok) then {
                private _st = ["msg.inSession", _sc] call EEM_fnc_tr;
                [ "session", _st, _sc ] call EEM_fnc_stateNotify;
            };
        };

        case "resync.required": { [] call EEM_fnc_requestSnapshot; };
        // Branches (docs/BRANCHES.md).
        case "branch.state": {
            // A branch handover carries the whole folded state, not a tail:
            // rebuild like a restore.
            private _bn = _m getOrDefault ["branch", "main"];
            private _bs = _m getOrDefault ["state", nil];
            // A create answer (created, not switched) does not move this client: the server
            // keeps it on its current branch. Adopting the state here set EEM_branch to the new
            // name while the server still delivered the old branch's ops, so ops were filed on
            // one branch and the scene followed another. fn_dockMine switches explicitly.
            private _onlyCreated = ((_m getOrDefault ["created", false]) isEqualTo true) && {!((_m getOrDefault ["switched", false]) isEqualTo true)};
            if (_onlyCreated) then {
                diag_log text format ["[EEM] branch %1 created (fork at rev %2); staying on %3 until a switch", _bn, _m getOrDefault ["revision", 0], missionNamespace getVariable ["EEM_branch", "main"]];
                ["branch.list", ""] call EEM_fnc_sendCtrl;
            };
            if ((!_onlyCreated) && {isNil "_bs"}) then {
                diag_log text format ["[EEM] branch %1 state missing", _bn];
            };
            if ((!_onlyCreated) && {!(isNil "_bs")}) then {
                diag_log text format ["[EEM] switching to branch %1 (rev %2)", _bn, _m getOrDefault ["revision", 0]];
                systemChat (["msg.branchSwitched", _bn] call EEM_fnc_tr);
                // restoreSnapshot wants a wrapper {state, revision, ...}, not the bare
                // folded state. It is queued: drainInbox runs it unscheduled, where
                // collect3DENHistory is allowed, and only then sets EEM_branch/EEM_lastSeq.
                private _wrap = createHashMap;
                _wrap set ["state", _bs];
                _wrap set ["revision", _m getOrDefault ["revision", 0]];
                _wrap set ["branch", _bn];
                _wrap set ["seq", _m getOrDefault ["seq", 0]];
                missionNamespace setVariable ["EEM_restorePending", _wrap];
            };
        };
        case "branch.list": {
            private _rows = [];
            {
                if (_x isEqualType createHashMap) then {
                    _rows pushBack [_x getOrDefault ["name", "?"], _x getOrDefault ["base", 0], _x getOrDefault ["seq", 0], _x getOrDefault ["merged", false]];
                };
            } forEach (_m getOrDefault ["branches", []]);
            missionNamespace setVariable ["EEM_branches", _rows];
            diag_log text format ["[EEM] branches: %1 (current %2)", _rows, _m getOrDefault ["current", "main"]];
        };
        case "branch.merged": {
            private _mn = _m getOrDefault ["branch", "?"];
            private _mc = count (_m getOrDefault ["conflicts", []]);
            private _mcTxt = "";
            if (_mc > 0) then { _mcTxt = format [" — %1 conflict(s) resolved to main", _mc]; };
            systemChat (["msg.merged", _mn, _m getOrDefault ["applied", 0], _mcTxt] call EEM_fnc_tr);
            diag_log text format ["[EEM] branch.merged %1 applied=%2 conflicts=%3 entities=%4", _mn, _m getOrDefault ["applied", 0], _mc, _m getOrDefault ["conflictedEntities", []]];
        };
        case "branch.mergeFailed": {
            private _fc = _m getOrDefault ["conflicts", []];
            systemChat (["msg.mergeRefused", count _fc] call EEM_fnc_tr);
            diag_log text format ["[EEM] branch.mergeFailed %1 conflicts=%2", _m getOrDefault ["branch", "?"], _fc];
        };
        case "diff.state": {
            private _df = _m getOrDefault ["diff", createHashMap];
            missionNamespace setVariable ["EEM_lastDiff", _df];
            // Compact form for the panel (fn_actSnapshotDiff reads it back).
            private _dsum = [_df, (_m getOrDefault ["from", 0]), (_m getOrDefault ["to", 0])] call EEM_fnc_diffSummary;
            if ((_m getOrDefault ["reqId", ""]) isEqualType "") then { if ((_m getOrDefault ["reqId", ""]) != "") then { _dsum set ["reqId", (_m getOrDefault ["reqId", ""])]; }; };
            missionNamespace setVariable ["EEM_lastDiffSummary", _dsum];
            if (!isNil "EEM_fnc_panelPush") then { ["diff.state", _dsum] call EEM_fnc_panelPush; };
            private _c = _df getOrDefault ["counts", createHashMap];
            diag_log text format ["[EEM] diff %1..%2 created=%3 deleted=%4 modified=%5", _m getOrDefault ["from", 0], _m getOrDefault ["to", 0], _c getOrDefault ["created", 0], _c getOrDefault ["deleted", 0], _c getOrDefault ["modified", 0]];
        };
        case "revert.done": {
            systemChat (["msg.reverted", _m getOrDefault ["to", 0], _m getOrDefault ["applied", 0]] call EEM_fnc_tr);
        };
        case "error": {
            diag_log text format ["[EEM] server error: %1 %2", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]];
            // A refused mission.replace (fn_missionShare): say why and offer it again.
            if ((_m getOrDefault ["reqId", ""]) isEqualTo "mreplace") then {
                missionNamespace setVariable ["EEM_replaceWait", -1];
                missionNamespace setVariable ["EEM_missionChanged", "load"];
                diag_log text format ["[EEM] missionShare: refused by the server (%1 %2)", _m getOrDefault ["code", "?"], _m getOrDefault ["detail", ""]];
                [(["msg.missionShareRefused", (_m getOrDefault ["code", "?"]), (_m getOrDefault ["detail", ""])] call EEM_fnc_tr), 2] call EEM_fnc_menuSay;
            };
            // The server refused the join (world-mismatch): say which terrain and mods it needs.
            if ((_m getOrDefault ["code", ""]) isEqualTo "world-mismatch") then {
                private _wce = [_m] call EEM_fnc_worldCheck;
                private _wtxt = _wce getOrDefault ["message", (_m getOrDefault ["detail", "terrain mismatch"])];
                diag_log text format ["[EEM] join refused by the server: %1", _wtxt];
                missionNamespace setVariable ["EEM_joined", false];
                missionNamespace setVariable ["EEM_sessionId", ""];
                missionNamespace setVariable ["EEM_listening", true];
                // Keep what the dock's "Stay here" (rejoin detached) and "Switch" buttons need.
                private _lj = missionNamespace getVariable ["EEM_lastJoin", createHashMap];
                private _wr = createHashMapFromArray [["world", _m getOrDefault ["world", ""]], ["have", worldName], ["message", _wtxt]];
                if (_lj isEqualType createHashMap) then {
                    _wr set ["sid", _lj getOrDefault ["sid", ""]];
                    _wr set ["code", _lj getOrDefault ["code", ""]];
                    _wr set ["password", _lj getOrDefault ["password", ""]];
                };
                missionNamespace setVariable ["EEM_worldRefusal", _wr];
                [_wtxt, 2] call EEM_fnc_notify;
            };
        };
        // Mission-file summary from the extension (transfers never reach SQF).
        case "mfile.note": { [_m] call EEM_fnc_mfileNote; };
        default {};
    };
