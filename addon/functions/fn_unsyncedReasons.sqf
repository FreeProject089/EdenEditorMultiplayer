    // The fixed list of reasons a change is not shared, for the unsynced record (fn_unsyncedNote).
    //   call EEM_fnc_unsyncedReasons  ->  HashMap id -> [whyKey, doKey, action, side]
    // side: "local" (this PC changed something that was not sent), "remote" (something received
    // was not written here), "info" (a standing gap, not a change; not counted in the badge).
    // action: what the dock button does (fn_unsyncedList): codeOn, askHost, askHolder,
    // installMod, addonOn, authorDocs, follow, none.
    // tests/unsynced_reasons.test.ts checks that every id has both keys in EN and FR and a caller.
    private _t = missionNamespace getVariable ["EEM_unsyncedReasonMap", nil];
    if (!isNil "_t") exitWith { _t };
    _t = createHashMapFromArray [
        ["code_off", ["unsynced.why.code_off", "unsynced.do.code_off", "codeOn", "local"]],
        ["code_rejected", ["unsynced.why.code_rejected", "unsynced.do.code_off", "codeOn", "local"]],
        ["rule", ["unsynced.why.rule", "unsynced.do.rule", "none", "local"]],
        ["never_send", ["unsynced.why.never_send", "unsynced.do.never_send", "none", "local"]],
        ["too_large", ["unsynced.why.too_large", "unsynced.do.too_large", "authorDocs", "local"]],
        ["not_allowed", ["unsynced.why.not_allowed", "unsynced.do.never_send", "none", "local"]],
        ["spec_cap", ["unsynced.why.spec_cap", "unsynced.do.spec_cap", "authorDocs", "local"]],
        ["locked", ["unsynced.why.locked", "unsynced.do.locked", "askHolder", "local"]],
        ["viewer", ["unsynced.why.viewer", "unsynced.do.viewer", "askHost", "local"]],
        ["edits_off", ["unsynced.why.edits_off", "unsynced.do.edits_off", "askHost", "local"]],
        ["detached", ["unsynced.why.detached", "unsynced.do.detached", "follow", "local"]],
        ["remote_code_off", ["unsynced.why.remote_code_off", "unsynced.do.code_off", "codeOn", "remote"]],
        ["remote_rule", ["unsynced.why.remote_rule", "unsynced.do.rule", "none", "remote"]],
        ["remote_too_large", ["unsynced.why.remote_too_large", "unsynced.do.too_large", "authorDocs", "remote"]],
        ["remote_mod_missing", ["unsynced.why.remote_mod_missing", "unsynced.do.install", "installMod", "remote"]],
        ["missing_content", ["unsynced.why.missing_content", "unsynced.do.install", "installMod", "info"]],
        ["addon_off", ["unsynced.why.addon_off", "unsynced.do.addon_off", "addonOn", "info"]],
        ["mod_no_addon", ["unsynced.why.mod_no_addon", "unsynced.do.mod_no_addon", "authorDocs", "info"]]
    ];
    missionNamespace setVariable ["EEM_unsyncedReasonMap", _t];
    _t
