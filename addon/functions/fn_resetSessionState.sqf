    // One place that knows what per-session / per-mission state exists, so a
    // join, a mission change and a restore all forget the same things.
    //
    // Modes:
    //   "session"  everything: the client is being placed into (another)
    //              session, so nothing the previous one left may leak in. A
    //              client that was in session A at revision 500 and is placed
    //              into B used to send since=500 and drop every B op <= 500 as
    //              stale.
    //   "restore"  like "session" but the inbox is kept: session.state queued
    //              the ops that follow the snapshot BEFORE the restore runs.
    //   "mission"  only what is keyed to the Eden mission (identity maps,
    //              baseline, undo stacks): Eden numeric ids are reused by a
    //              fresh mission, so the old maps would resolve to the wrong
    //              entities. The server watermark is untouched.
    // EEM_applyQueue is never touched: it is the FIFO of history blocks that
    // are still to run, and dropping entries would unbalance it.
    params [["_mode", "session"]];
    diag_log text format ["[EEM] resetSessionState mode=%1", _mode];
    missionNamespace setVariable ["EEM_uuidToEden", createHashMap];
    missionNamespace setVariable ["EEM_edenToUuid", createHashMap];
    missionNamespace setVariable ["EEM_baseline", createHashMap];
    missionNamespace setVariable ["EEM_connReady", false];
    missionNamespace setVariable ["EEM_missionReady", false];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_myPreimages", createHashMap];
    missionNamespace setVariable ["EEM_redoStack", []];
    missionNamespace setVariable ["EEM_effectOps", createHashMap];
    missionNamespace setVariable ["EEM_entTouched", createHashMap];
    missionNamespace setVariable ["EEM_parkedConns", []];
    missionNamespace setVariable ["EEM_genBase", createHashMap];
    missionNamespace setVariable ["EEM_genCursor", 0];
    missionNamespace setVariable ["EEM_leaderWants", createHashMap];
    missionNamespace setVariable ["EEM_rebaselinePending", true];
    missionNamespace setVariable ["EEM_captureTimer", -1];
    if (_mode == "mission") exitWith { true };
    missionNamespace setVariable ["EEM_detached", false];
    missionNamespace setVariable ["EEM_worldRefusal", createHashMap];
    // Parked missing-content records belong to the session they came from. A
    // restore re-parks what it still cannot create, so clearing here is correct
    // for both modes; the "mission" mode above keeps them (they are not Eden ids).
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
        // The code gate is a property of the session: a new session starts closed until the
        // server says otherwise (fn_applySessionSettings). Nothing allowed in session A may
        // carry over to B. A restore stays inside the session and keeps it.
        missionNamespace setVariable ["EEM_allowInit", false];
        missionNamespace setVariable ["EEM_allowInitKnown", false];
        missionNamespace setVariable ["EEM_inbox", []];
        missionNamespace setVariable ["EEM_restorePending", nil];
    };
    true
