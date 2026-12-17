    // Join bulk state: the ops tail, plus the snapshot when the tail alone cannot
    // bring this client up to date. Only queues; the unscheduled drains apply.
    //   [msg] call EEM_fnc_onSessionState      msg: session.state or snapshot.state
    // Only session.state marks the client joined; snapshot.state (resync, restore) just queues.
    params ["_m"];
    private _kind = _m getOrDefault ["kind", ""];
    private _rev = _m getOrDefault ["revision", 0];
    private _snap = _m getOrDefault ["snapshot", nil];
    private _snapRev = -1;
    private _haveSnap = false;
    if (!isNil "_snap") then {
        if (_snap isEqualType createHashMap) then {
            _haveSnap = true;
            _snapRev = _snap getOrDefault ["revision", -1];
        };
    };
    private _ops = _m getOrDefault ["ops", []];
    if (!(_ops isEqualType [])) then { _ops = []; };
    private _last = missionNamespace getVariable ["EEM_lastApplied", 0];
    diag_log text format ["[EEM] session.state rev=%1 snapRev=%2 ops=%3 lastApplied=%4", _rev, _snapRev, count _ops, _last];
    // A resume / Rejoin answer behind what this client applied means the server lost the
    // session (restart) and the join made a new empty one. Verifying would heal the scene
    // against nothing: skip it and drop the resume record.
    if ((_kind == "session.state") && {(_rev < _last)} && {((missionNamespace getVariable ["EEM_resumeVerifyAt", -1]) >= 0)}) then {
        missionNamespace setVariable ["EEM_resumeVerifyAt", -1];
        uiNamespace setVariable ["EEM_resume", nil];
        diag_log text format ["[EEM] preview: the session came back at rev %1, below lastApplied %2 (it vanished on the server); verify skipped, resume record dropped", _rev, _last];
        [(["msg.resumeGone", _rev, _last] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    };

    private _first = -1;
    if ((count _ops) > 0) then {
        private _o0 = _ops select 0;
        if (_o0 isEqualType createHashMap) then { _first = _o0 getOrDefault ["revision", -1]; };
    };

    // In a compacted log the tail starts after the snapshot revision, a gap no resync
    // can fill. Then the snapshot is the state to adopt and the tail continues from it.
    // With a contiguous tail the ops alone are enough and nothing is wiped.
    private _needSnap = false;
    if (_haveSnap && {(_snapRev > _last)}) then {
        if (((count _ops) == 0) || {(_first > (_last + 1))}) then { _needSnap = true; };
    };

    if ((count _ops) > 0) then {
        private _box = missionNamespace getVariable ["EEM_inbox", []];
        _box append _ops;
        missionNamespace setVariable ["EEM_inbox", _box];
    };
    // Wipe and rebuild on an explicit restore, or in the compacted-log case.
    if (_haveSnap && {((_m getOrDefault ["restore", false]) || _needSnap)}) then {
        if (_needSnap) then {
            diag_log text format ["[EEM] session.state: the log is compacted (tail starts at %1, this client is at %2); adopting snapshot rev %3", _first, _last, _snapRev];
        };
        systemChat ("[EEM] " + (["msg.snapshotReceived"] call EEM_fnc_tr));
        missionNamespace setVariable ["EEM_restorePending", _snap];
    };
    if ((!_haveSnap) && {((count _ops) > 0)} && {(_first > (_last + 1))}) then {
        diag_log text format ["[EEM] session.state: the tail starts at rev %1 but this client is at %2 and no snapshot came with it; waiting for a resync", _first, _last];
    };

    // The missing content may be installed now: retry parked records on the next drain.
    missionNamespace setVariable ["EEM_missingRetry", true];
    // Joined: capture and presence may run. The baseline is rebuilt in the next drain,
    // before the ops above apply, so existing local content is adopted, not announced.
    if (_kind == "session.state") then {
        missionNamespace setVariable ["EEM_joined", true];
        // The session's mission folder name (server 0.6.0; fn_localCopyTarget falls back to a slug).
        private _mfi = _m getOrDefault ["missionFile", createHashMap];
        if (_mfi isEqualType createHashMap) then { missionNamespace setVariable ["EEM_missionFile", _mfi]; };
        // Server features (docs/PROJECTS.md section 17): "projects" means commits, checkpoints and the
        // project block below; absent on 0.6 servers.
        private _fts = _m getOrDefault ["features", []];
        if !(_fts isEqualType []) then { _fts = []; };
        missionNamespace setVariable ["EEM_serverProjects", ("projects" in _fts)];
        // Every feature, for the parts that need one (fn_eprefShare sends prefs.offer only with "prefsOffer").
        missionNamespace setVariable ["EEM_serverFeatures", (_fts select { _x isEqualType "" })];
        // ...and which server said so: a later connection elsewhere must not inherit them (fn_sessImport).
        missionNamespace setVariable ["EEM_serverFeaturesUrl", uiNamespace getVariable ["EEM_connUrl", ""]];
        // Identity (0.7.0): remembered per address so the next join there asks for a secret, and
        // forgotten when the server stops announcing it (fn_idSecret).
        ["features", missionNamespace getVariable ["EEM_serverFeatures", []]] call EEM_fnc_idSecret;
        private _prj = _m getOrDefault ["project", createHashMap];
        if !(_prj isEqualType createHashMap) then { _prj = createHashMap; };
        missionNamespace setVariable ["EEM_project", _prj];
        // fn_syncWatch verifies on its own about 5 s after the join has settled.
        missionNamespace setVariable ["EEM_syncLastOk", false];
        missionNamespace setVariable ["EEM_syncVerifyIval", 15];
        missionNamespace setVariable ["EEM_syncVerifyAt", diag_tickTime - 10];
        // Rebuild the baseline only on a first join or a session change
        // (resetSessionState clears EEM_baselineFor).
        private _bf = missionNamespace getVariable ["EEM_baselineFor", ""];
        private _sidNow = missionNamespace getVariable ["EEM_sessionId", ""];
        if (_bf != _sidNow) then {
            missionNamespace setVariable ["EEM_rebaselinePending", true];
            missionNamespace setVariable ["EEM_baselineFor", _sidNow];
            // Seed: a session that never had an op (revision 0, no tail, no snapshot content)
            // receives this mission instead of adopting it silently. Before this, a host's
            // existing scene was folded into the baseline as "already synced" and never sent,
            // so joiners got an empty session (RPT 2026-11-30: rev=0, backup objects=3/3).
            // Only the host or an admin seeds (role from `you`, else from clients[]), so two
            // members arriving together cannot both upload. An editor adopts as before and is
            // told that its local content is not sent (drainInbox, EEM_seedRefused).
            private _snapEnts = 0;
            if (_haveSnap) then {
                private _sst = _snap getOrDefault ["state", createHashMap];
                if (_sst isEqualType createHashMap) then {
                    private _sse = _sst getOrDefault ["entities", createHashMap];
                    if (_sse isEqualType createHashMap) then { _snapEnts = count _sse; };
                };
            };
            private _myRole = "";
            private _myId = missionNamespace getVariable ["EEM_clientId", ""];
            private _you = _m getOrDefault ["you", createHashMap];
            if (_you isEqualType createHashMap) then { _myRole = _you getOrDefault ["role", ""]; };
            if (!(_myRole isEqualType "")) then { _myRole = ""; };
            if (_myRole == "") then {
                {
                    if ((_x isEqualType createHashMap) && {((_x getOrDefault ["clientId", ""]) isEqualTo _myId)}) then { _myRole = _x getOrDefault ["role", ""]; };
                } forEach (_m getOrDefault ["clients", []]);
            };
            if (!(_myRole isEqualType "")) then { _myRole = ""; };
            private _empty = (_rev isEqualTo 0) && {(count _ops) == 0} && {_snapEnts == 0} && {!((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true)};
            private _seed = [_empty, _myRole] call EEM_fnc_seedAllowed;
            missionNamespace setVariable ["EEM_seedPending", _seed];
            missionNamespace setVariable ["EEM_seedRefused", (_empty && {!_seed})];
            diag_log text format ["[EEM] session.state: new baseline for %1, seed=%2 (rev=%3 ops=%4 snapshotEntities=%5 role=%6)", _sidNow, _seed, _rev, count _ops, _snapEnts, _myRole];
        } else {
            // Reconnect to the same session: the baseline is kept so edits made
            // offline are diffed and sent, not absorbed. Arm the capture timer,
            // since nothing else will if Eden is not touched again.
            if (!(missionNamespace getVariable ["EEM_rebaselinePending", false])) then {
                missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
            };
        };
    };
