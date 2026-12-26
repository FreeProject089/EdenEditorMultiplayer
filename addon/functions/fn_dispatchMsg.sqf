    // Route one decoded server message to its handler.
    //   [message hashmap] call EEM_fnc_dispatchMsg  ->  false when dropped (not a map, wrong terrain)
    params ["_m"];
    if (!(_m isEqualType createHashMap)) exitWith { ["warn", "net", "message dropped", ["type", typeName _m, "why", "not a message map"]] call EEM_fnc_log; false };
    private _kind = _m getOrDefault ["kind", ""];
    // The last kind routed: the autotest (AT324) proves a reassembled frame reached this point.
    missionNamespace setVariable ["EEM_lastMsgKind", _kind];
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
    // The dock observes every message through panelTap, which is optional and must stay cheap.
    if (!isNil "EEM_fnc_panelTap") then { [_m] call EEM_fnc_panelTap; };
    // Session settings (the allowInit code gate) apply before any op of the same frame.
    if (_kind in ["session.state", "session.created", "lobby.state"]) then { [_m] call EEM_fnc_applySessionSettings; };
    if (_kind == "session.state") then { [_m] call EEM_fnc_lastSessionNote; };
    // In: the invite this join carried is spent, a refusal said before it is over (fn_allow).
    if ((_kind == "session.state") && {!_detSt}) then { ["joined"] call EEM_fnc_allow; };
    // Who each member is to the server (host and admins only), and this member's current role.
    if (_kind == "lobby.state") then { ["lobby", _m] call EEM_fnc_people; };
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
                ["info", "net", "broadcast dropped", ["why", "a session this client refused"]] call EEM_fnc_log;
            };
            // Remember who did what, for the coalesced toast (own ops skipped inside).
            if ((!isNil "_op") && {!_stale}) then { [_op, (_m getOrDefault ["by", createHashMap])] call EEM_fnc_activityNote; };
            if ((!isNil "_op") && {!_stale}) then {
                private _box = missionNamespace getVariable ["EEM_inbox", []];
                _box pushBack _op;
                // Bounded. Clearing breaks the revision sequence, so ask for a resync.
                if ((count _box) > 5000) then {
                    ["queue.overflow", "inbox"] call EEM_fnc_diagCount;
                    ["error", "inbox", "overflow", ["ops", count _box, "then", "cleared, resync asked"]] call EEM_fnc_log;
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
                        [_jm, _sid] call EEM_fnc_joinSend;
                        missionNamespace setVariable ["EEM_listening", false];
                        ["info", "net", "join request", ["sid", _sid, "then", "joining"]] call EEM_fnc_log;
                    } else {
                        ["warn", "net", "join request ignored", ["why", "no sessionId"]] call EEM_fnc_log;
                    };
                };
            } else {
                ["warn", "net", "join request ignored", ["via", _via, "why", "not from the server"]] call EEM_fnc_log;
            };
        };
        // Logged, not shown in Eden: the browser asked, so the browser shows the answer.
        case "join.refused": {
            private _code2 = _m getOrDefault ["code", "?"];
            ["refuse", _code2] call EEM_fnc_diagCount;
            ["warn", "server", "join-refused", ["err", _code2]] call EEM_fnc_log;
        };
        case "session.state";
        case "snapshot.state": {
            private _tState = diag_tickTime;
            if (_detSt) then { [_m] call EEM_fnc_detachedEnter; } else { [_m] call EEM_fnc_onSessionState; };
            // The bulk state of a join, resync or restore: only queued here, the drains apply it.
            ["state", diag_tickTime - _tState, count (_m getOrDefault ["ops", []])] call EEM_fnc_perfNote;
            // Bind the saved mission folder once the server has accepted us.
            if ((_kind == "session.state") && {!_detSt}) then { [_m] call EEM_fnc_mfileOnJoin; };
        };
        case "presence.state": { [_m getOrDefault ["clients", []]] call EEM_fnc_onPresenceState; };
        case "live.state": { [_m] call EEM_fnc_onLiveState; };
        case "ping.state": { [_m] call EEM_fnc_onPingState; };
        // Another player offers their editor preferences: kept for the Settings card, nothing written.
        case "prefs.state": { [_m] call EEM_fnc_onPrefsOffer; };
        // Import session over the socket (fn_sessImport): the server checked the upload, then the
        // commit's answer. The acks of a running upload and the export parts never get here (the
        // extension takes them); a one-chunk upload's refusal and a cancel's ack do.
        case "session.import.inspect": { ["inspected", _m] call EEM_fnc_sessImport; };
        case "session.import.ack": { ["acked", _m] call EEM_fnc_sessImport; };
        case "session.imported": { ["imported", _m] call EEM_fnc_sessImport; };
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
            ["warn", "sync", "mismatch", ["rev", _m getOrDefault ["revision", -1], "expected", _m getOrDefault ["expected", "?"]]] call EEM_fnc_log;
            missionNamespace setVariable ["EEM_desyncAt", diag_tickTime];
            // Repair only the entities that differ.
            [] call EEM_fnc_healStart;
        };
        // Mission replace (docs/dev/protocol.md): another mission became the session's mission.
        case "mission.replaced": { [_m] call EEM_fnc_onMissionReplaced; };
        case "sync.digests.page": { [_m] call EEM_fnc_healOnDigests; };
        case "sync.entities.page": { [_m] call EEM_fnc_healOnEntities; };
        case "sync.full.state": { [_m] call EEM_fnc_resyncRecv; };
        case "lock.warning";
        case "op.rejected": { [_m] call EEM_fnc_lockWarn; if ((_m getOrDefault ["kind", ""]) isEqualTo "op.rejected") then { ["rejected", _m] call EEM_fnc_unsyncedRemote; }; };
        case "op.overridden": { [_m] call EEM_fnc_onOverridden; };
        case "snapshot.saved": {
            private _cache = missionNamespace getVariable ["EEM_snapshots", []];
            // Label and author are members' words: through the network-text cleaner (fn_netText).
            _cache pushBack [_m getOrDefault ["revision", 0], [_m getOrDefault ["label", ""], 80] call EEM_fnc_netText, _m getOrDefault ["digest", ""], [_m getOrDefault ["byName", ""], 48] call EEM_fnc_netText, _m getOrDefault ["at", ""], _m getOrDefault ["id", ""]];
            if ((count _cache) > 10) then { _cache = _cache select [(count _cache) - 10, 10]; };
            missionNamespace setVariable ["EEM_snapshots", _cache];
            // An automatic snapshot is only listed: no chat line and no save on this PC, so a busy
            // session does not stall every client each time the server takes one.
            private _snLabel = [_m getOrDefault ["label", ""], 80] call EEM_fnc_netText;
            private _snAuto = ((_snLabel isEqualTo "") || {_snLabel isEqualTo "auto"}) && {(_m getOrDefault ["by", ""]) isEqualTo ""};
            if (_snAuto) exitWith { ["info", "snapshot", "auto listed", ["rev", _m getOrDefault ["revision", 0]]] call EEM_fnc_log; };
            systemChat (["msg.snapshotSaved", _m getOrDefault ["revision", 0], _snLabel] call EEM_fnc_tr);
            // A named version on the server is also a moment to refresh the copy on this PC.
            ["version"] call EEM_fnc_localCopyRun;
        };
        case "session.closed": {
            // The host left or closed the session (0.6.0, no handoff): a member saves the copy on
            // this PC, is told where it is and that anyone can host it again (fn_hostGone).
            private _hgSid = missionNamespace getVariable ["EEM_sessionId", ""];
            private _cSid = _m getOrDefault ["sessionId", ""];
            private _hgRsn = _m getOrDefault ["reason", ""];
            if ((_cSid isEqualType "") && {_cSid != ""} && {!(_cSid isEqualTo _hgSid)}) then {
                ["info", "session", "close ignored", ["sid", _cSid, "mine", _hgSid, "why", "not this session"]] call EEM_fnc_log;
            } else {
                private _hg = ["closed", (uiNamespace getVariable ["EEM_serverEmbedded", false]) isEqualTo true, (missionNamespace getVariable ["EEM_myRole", ""]) isEqualTo "host", (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true, 0, (uiNamespace getVariable ["EEM_hostGoneSid", ""]) isEqualTo _hgSid, _hgRsn] call EEM_fnc_hostGoneDecide;
                ["warn", "session", "closed", ["sid", _cSid, "reason", _hgRsn, "kept", _m getOrDefault ["kept", false], "decision", _hg]] call EEM_fnc_log;
                if (_hg select 0) then { ["closed", (_hg select 1)] call EEM_fnc_hostGone; } else { ["closed"] call EEM_fnc_localCopyRun; };
            };
        };
        case "snapshot.list": {
            // Normalize to [revision, label, digest] rows (same as .saved).
            private _norm = [];
            {
                if (_x isEqualType createHashMap) then {
                    _norm pushBack [_x getOrDefault ["revision", 0], [_x getOrDefault ["label", ""], 80] call EEM_fnc_netText, _x getOrDefault ["digest", ""], [_x getOrDefault ["byName", ""], 48] call EEM_fnc_netText, _x getOrDefault ["at", ""], _x getOrDefault ["id", ""]];
                };
            } forEach (_m getOrDefault ["snapshots", []]);
            missionNamespace setVariable ["EEM_snapshots", _norm];
            ["info", "snapshot", "list", ["n", count _norm, "rows", _norm]] call EEM_fnc_log;
            systemChat (["msg.snapshotsKnown", count _norm] call EEM_fnc_tr);
        };
        case "session.created": {
            // An older server omits `ok`; only an explicit false is a refusal.
            private _ok = !((_m getOrDefault ["ok", true]) isEqualTo false);
            // fn_panelTap records the session and fn_dockTap shows the invite code; this only
            // logs and notifies. A refused create is not announced as "in session".
            private _sc = _m getOrDefault ["sessionId", "?"];
            [(["warn", "info"] select _ok), "session", "created", ["ok", _ok, "sid", _sc, "detail", _m getOrDefault ["detail", ""]]] call EEM_fnc_log;
            if (_ok) then {
                private _st = ["msg.inSession", _sc] call EEM_fnc_tr;
                [ "session", _st, _sc ] call EEM_fnc_stateNotify;
            };
        };

        case "resync.required": { [] call EEM_fnc_requestSnapshot; };
        // Branches (docs/dev/sync.md).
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
                ["info", "branch", "created", ["branch", _bn, "rev", _m getOrDefault ["revision", 0], "staying", missionNamespace getVariable ["EEM_branch", "main"]]] call EEM_fnc_log;
                ["branch.list", ""] call EEM_fnc_sendCtrl;
            };
            if ((!_onlyCreated) && {isNil "_bs"}) then {
                ["error", "branch", "state missing", ["branch", _bn]] call EEM_fnc_log;
            };
            if ((!_onlyCreated) && {!(isNil "_bs")}) then {
                ["info", "branch", "switching", ["branch", _bn, "rev", _m getOrDefault ["revision", 0]]] call EEM_fnc_log;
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
                    _rows pushBack [[_x getOrDefault ["name", "?"], 40] call EEM_fnc_netText, _x getOrDefault ["base", 0], _x getOrDefault ["seq", 0], _x getOrDefault ["merged", false]];
                };
            } forEach (_m getOrDefault ["branches", []]);
            missionNamespace setVariable ["EEM_branches", _rows];
            ["info", "branch", "list", ["n", count _rows, "current", _m getOrDefault ["current", "main"], "rows", _rows]] call EEM_fnc_log;
        };
        case "branch.merged": {
            private _mn = _m getOrDefault ["branch", "?"];
            private _mc = count (_m getOrDefault ["conflicts", []]);
            private _mcTxt = "";
            if (_mc > 0) then { _mcTxt = format [" — %1 conflict(s) resolved to main", _mc]; };
            systemChat (["msg.merged", _mn, _m getOrDefault ["applied", 0], _mcTxt] call EEM_fnc_tr);
            ["info", "branch", "merged", ["branch", _mn, "applied", _m getOrDefault ["applied", 0], "conflicts", _mc, "entities", _m getOrDefault ["conflictedEntities", []]]] call EEM_fnc_log;
        };
        case "branch.mergeFailed": {
            private _fc = _m getOrDefault ["conflicts", []];
            systemChat (["msg.mergeRefused", count _fc] call EEM_fnc_tr);
            diag_log text format ["[EEM] branch.mergeFailed %1 conflicts=%2", _m getOrDefault ["branch", "?"], _fc];
            ["warn", "branch", "merge failed", ["conflicts", count _fc]] call EEM_fnc_log;
            // State for the UI (fn_mergeConflictsNote): counts per kind, for "keep ours / keep theirs".
            [_m] call EEM_fnc_mergeConflictsNote;
        };
        case "diff.state": {
            private _df = _m getOrDefault ["diff", createHashMap];
            missionNamespace setVariable ["EEM_lastDiff", _df];
            // Compact form for the dock (fn_actSnapshotDiff reads it back).
            private _dsum = [_df, (_m getOrDefault ["from", 0]), (_m getOrDefault ["to", 0])] call EEM_fnc_diffSummary;
            if ((_m getOrDefault ["reqId", ""]) isEqualType "") then { if ((_m getOrDefault ["reqId", ""]) != "") then { _dsum set ["reqId", (_m getOrDefault ["reqId", ""])]; }; };
            missionNamespace setVariable ["EEM_lastDiffSummary", _dsum];
            private _c = _df getOrDefault ["counts", createHashMap];
            ["info", "snapshot", "diff", ["from", _m getOrDefault ["from", 0], "to", _m getOrDefault ["to", 0], "created", _c getOrDefault ["created", 0], "deleted", _c getOrDefault ["deleted", 0], "modified", _c getOrDefault ["modified", 0]]] call EEM_fnc_log;
        };
        // A shared restore is in (its ops were sent before this frame): dock and chat say so
        // (fn_dockTap). fn_syncWatch verifies as soon as those ops are applied here.
        case "snapshot.restored": {
            ["info", "snapshot", "restored", ["rev", _m getOrDefault ["revision", -1], "ops", _m getOrDefault ["applied", 0], "head", _m getOrDefault ["head", -1], "verified", _m getOrDefault ["verified", "?"]]] call EEM_fnc_log;
            missionNamespace setVariable ["EEM_syncVerifyAt", -1000];
        };
        case "revert.done": {
            systemChat (["msg.reverted", _m getOrDefault ["to", 0], _m getOrDefault ["applied", 0]] call EEM_fnc_tr);
        };
        case "error": {
            // A server that does not answer the question about this seat: the join leaves without the
            // token, and the refusal is nobody's error.
            if (["refused", _m] call EEM_fnc_seatProof) exitWith { ["info", "net", "seat question refused", ["err", _m getOrDefault ["code", "?"], "then", "joined as before"]] call EEM_fnc_log; };
            ["refuse", _m getOrDefault ["code", "?"]] call EEM_fnc_diagCount;
            ["warn", "server", "refused", ["err", _m getOrDefault ["code", "?"], "detail", _m getOrDefault ["detail", ""]]] call EEM_fnc_log;
            // An edit refused for the member's role is not shared (unsynced record, fn_unsyncedRemote).
            // Kept out after a kick, or an id the server does not show to strangers (0.7.0): one plain
            // message, no retry (fn_sessionRefused).
            if ((_m getOrDefault ["code", ""]) in ["banned", "unknown-session"]) then { [(_m getOrDefault ["code", ""]), _m] call EEM_fnc_sessionRefused; };
            // A lock, a list or an invite that does not open (a join or create waiting for its
            // answer), or a refusal of this host's own list request: said in plain words (fn_allow).
            ["error", _m] call EEM_fnc_allow;
            if ((_m getOrDefault ["code", ""]) isEqualTo "op-denied") then { ["denied", _m] call EEM_fnc_unsyncedRemote; };
            // A write refused because the server is full (0.7.0: commits, versions, branches, merges,
            // restores, mission files...): said in plain words, not only logged (fn_serverLimit).
            if ((_m getOrDefault ["code", ""]) isEqualTo "storage-full") then { ["storage-full", "error"] call EEM_fnc_serverLimit; };
            // A link walk refused (one per second per client): the heal stops, the next verify retries.
            if ((_m getOrDefault ["code", ""]) isEqualTo "heal-rate-limited") then { ["refused"] call EEM_fnc_healLinks; };
            // A reload the server puts off (fold budget, 0.7.1): asked again, or the mission stays old.
            if (((_m getOrDefault ["code", ""]) isEqualTo "rate-limited") && {((_m getOrDefault ["detail", ""]) find "snapshot.request") == 0}) then { ["refused"] call EEM_fnc_requestSnapshot; };
            // A restore that would empty or halve the mission waits for an explicit yes.
            if ((_m getOrDefault ["code", ""]) isEqualTo "restore-shrinks") then { [_m] call EEM_fnc_restoreConfirm; };
            // The branch this client remembers (preview, rejoin after the server or tunnel
            // restarted) is not in the session: back to main with a notice, not an error banner.
            if (((_m getOrDefault ["code", ""]) isEqualTo "unknown-branch") && {((_m getOrDefault ["detail", ""]) isEqualTo (missionNamespace getVariable ["EEM_branch", "main"]))} && {!((_m getOrDefault ["detail", ""]) isEqualTo "main")}) then {
                private _gone = _m getOrDefault ["detail", ""];
                missionNamespace setVariable ["EEM_branch", "main"];
                uiNamespace setVariable ["EEM_branchFallback", _gone];
                ["warn", "branch", "gone, back on main", ["branch", _gone, "why", "server restarted or branch deleted"]] call EEM_fnc_log;
                systemChat (["msg.branchGoneMain", _gone] call EEM_fnc_tr);
            };
            // A refused mission.replace (fn_missionShare): say why and offer it again.
            if ((_m getOrDefault ["reqId", ""]) isEqualTo "mreplace") then {
                missionNamespace setVariable ["EEM_replaceWait", -1];
                missionNamespace setVariable ["EEM_missionChanged", "load"];
                ["warn", "mission", "share refused", ["err", _m getOrDefault ["code", "?"], "detail", _m getOrDefault ["detail", ""]]] call EEM_fnc_log;
                [(["msg.missionShareRefused", (_m getOrDefault ["code", "?"]), (_m getOrDefault ["detail", ""])] call EEM_fnc_tr), 2] call EEM_fnc_menuSay;
            };
            // The server refused the join (world-mismatch): say which terrain and mods it needs.
            if ((_m getOrDefault ["code", ""]) isEqualTo "world-mismatch") then {
                private _wce = [_m] call EEM_fnc_worldCheck;
                private _wtxt = _wce getOrDefault ["message", (_m getOrDefault ["detail", "terrain mismatch"])];
                ["warn", "server", "join refused for the terrain", ["why", _wtxt]] call EEM_fnc_log;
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
        // 0.7.0: the identity secret (sent once, after a join that asked) and the console pass.
        // Neither is ever logged: both handlers log through fn_log, which omits them.
        case "identity.state": { ["store", _m] call EEM_fnc_idSecret; };
        // Whether this server knows this game's seat, asked before the resume token (fn_seatProof).
        case "seat.proof": { ["answer", _m] call EEM_fnc_seatProof; };
        // Who may come in (host and admins): the session's list, and an invite made for them (fn_allow).
        case "allow.state": { ["state", _m] call EEM_fnc_allow; };
        case "allow.invite": { ["invite", _m] call EEM_fnc_allow; };
        case "console.pass.state": { ["answer", _m] call EEM_fnc_consolePass; };
        default {};
    };
