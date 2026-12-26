    // Forget per-session / per-mission state, so a join, a mission change and a restore
    // all reset the same things.
    //   [mode] call EEM_fnc_resetSessionState  ->  true
    //   "session"  everything; e.g. a stale revision watermark from session A would make
    //              B's early ops look already applied.
    //   "restore"  like "session" but keeps the inbox: it already holds the ops that
    //              follow the snapshot.
    //   "mission"  only what is keyed to the Eden mission (identity maps, baseline, undo
    //              stacks), since a fresh mission reuses Eden ids. The revision is kept.
    // EEM_applyQueue is never touched: dropping entries would unbalance the FIFO of
    // pending history blocks.
    params [["_mode", "session"]];
    diag_log text format ["[EEM] resetSessionState mode=%1", _mode];
    missionNamespace setVariable ["EEM_uuidToEden", createHashMap];
    missionNamespace setVariable ["EEM_edenToUuid", createHashMap];
    missionNamespace setVariable ["EEM_baseline", createHashMap];
    // Layers and comments (fn_lcCapture): their identities and baseline go with the others.
    missionNamespace setVariable ["EEM_lcBase", createHashMap];
    missionNamespace setVariable ["EEM_lcU2K", createHashMap];
    missionNamespace setVariable ["EEM_lcMinted", createHashMap];
    missionNamespace setVariable ["EEM_connReady", false];
    missionNamespace setVariable ["EEM_missionReady", false];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_myPreimages", createHashMap];
    missionNamespace setVariable ["EEM_redoStack", []];
    missionNamespace setVariable ["EEM_genLeftOut", createHashMap];
    missionNamespace setVariable ["EEM_effectOps", createHashMap];
    missionNamespace setVariable ["EEM_entTouched", createHashMap];
    missionNamespace setVariable ["EEM_parkedConns", []];
    // Links known only from the server, groups no unit joined, terrain re-placement: same thing.
    missionNamespace setVariable ["EEM_connKnown", createHashMap];
    missionNamespace setVariable ["EEM_groupWants", createHashMap];
    missionNamespace setVariable ["EEM_remoteGroups", createHashMap];
    missionNamespace setVariable ["EEM_regroundQueue", []];
    // Parked waypoints and seats name uuids of the old session / mission.
    missionNamespace setVariable ["EEM_parkedWps", []];
    missionNamespace setVariable ["EEM_parkedCrew", []];
    missionNamespace setVariable ["EEM_genBase", createHashMap];
    // Values held for attributes of mods this PC lacks, and the bridge transfer state.
    missionNamespace setVariable ["EEM_genHeld", createHashMap];
    missionNamespace setVariable ["EEM_compatBridgeSt", createHashMap];
    missionNamespace setVariable ["EEM_loadoutSig", createHashMap];
    missionNamespace setVariable ["EEM_genCursor", 0];
    missionNamespace setVariable ["EEM_leaderWants", createHashMap];
    missionNamespace setVariable ["EEM_rebaselinePending", true];
    missionNamespace setVariable ["EEM_captureTimer", -1];
    if (_mode == "mission") exitWith { true };
    if (_mode == "session") then { ["drop", "the session was left"] call EEM_fnc_seatProof; };
    missionNamespace setVariable ["EEM_detached", false];
    missionNamespace setVariable ["EEM_worldNote", ""];
    missionNamespace setVariable ["EEM_worldRefusal", createHashMap];
    // What the server said about the members of the old session (fn_people).
    uiNamespace setVariable ["EEM_people", ["", createHashMap]];
    // Missing-content records belong to their session; a restore re-parks what it still
    // cannot create. "mission" mode keeps them, they are not Eden ids.
    missionNamespace setVariable ["EEM_ghosts", createHashMap];
    missionNamespace setVariable ["EEM_liveActive", false];
    missionNamespace setVariable ["EEM_liveArmed", false];
    missionNamespace setVariable ["EEM_missing", createHashMap];
    missionNamespace setVariable ["EEM_missingDirty", true];
    missionNamespace setVariable ["EEM_baselineFor", ""];
    missionNamespace setVariable ["EEM_resyncWant", false];
    missionNamespace setVariable ["EEM_resyncPending", nil];
    missionNamespace setVariable ["EEM_resyncQueue", []];
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_pendingOps", createHashMap];
    missionNamespace setVariable ["EEM_seenOpIds", []];
    missionNamespace setVariable ["EEM_lastVerifyRev", 0];
    missionNamespace setVariable ["EEM_lastSyncReq", -10];
    missionNamespace setVariable ["EEM_frags", createHashMap];
    if (_mode == "session") then {
        // The init-code gate belongs to the session: a new one starts closed until the server
        // says otherwise (fn_applySessionSettings). A restore keeps it.
        missionNamespace setVariable ["EEM_allowInit", false];
        missionNamespace setVariable ["EEM_allowInitKnown", false];
        missionNamespace setVariable ["EEM_allowInitServer", false];
        missionNamespace setVariable ["EEM_inbox", []];
        missionNamespace setVariable ["EEM_restorePending", nil];
        missionNamespace setVariable ["EEM_missionChanged", ""];
        missionNamespace setVariable ["EEM_replaceWait", -1];
        missionNamespace setVariable ["EEM_seedPending", false];
        missionNamespace setVariable ["EEM_seedRefused", false];
        missionNamespace setVariable ["EEM_missionFile", createHashMap];
        missionNamespace setVariable ["EEM_serverProjects", false];
        missionNamespace setVariable ["EEM_project", createHashMap];
        missionNamespace setVariable ["EEM_mfStatus", ""];
        missionNamespace setVariable ["EEM_worldFollowAt", -1];
        missionNamespace setVariable ["EEM_syncLastOk", false];
        missionNamespace setVariable ["EEM_syncVerifyIval", 15];
        // An explicit leave or another session: no terrain follow-up (fn_missionTerrainCheck).
        uiNamespace setVariable ["EEM_activeSession", nil];
    };
    true
