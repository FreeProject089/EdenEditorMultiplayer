// preInit: fills missionNamespace defaults and starts the main-menu watcher.
// The engine runs it when a world loads (including an Eden preview); preStart and init3DEN also
// call it, since it is not guaranteed to have run (AGENTS.md §4.22). Every default is guarded by isNil.
if (isNil "EEM_uuidToEden") then { missionNamespace setVariable ["EEM_uuidToEden", createHashMap]; };
if (isNil "EEM_edenToUuid") then { missionNamespace setVariable ["EEM_edenToUuid", createHashMap]; };
if (isNil "EEM_lang") then {
    // Follow the game language. `language` returns a name ("French"), not an ISO code,
    // so test its lowercased prefix; anything unrecognised falls back to English.
    private _l = language;
    if !(_l isEqualType "") then { _l = "" };
    private _low = toLower _l;
    private _lang = "en";
    if ((_low find "fr") == 0) then { _lang = "fr" };
    missionNamespace setVariable ["EEM_lang", _lang];
    diag_log text format ["[EEM] preInit: language=%1 -> EEM_lang=%2", _l, _lang];
};
if (isNil "EEM_lastApplied") then { missionNamespace setVariable ["EEM_lastApplied", 0]; };
if (isNil "EEM_clientId") then { missionNamespace setVariable ["EEM_clientId", ""]; };
if (isNil "EEM_applyDepth") then { missionNamespace setVariable ["EEM_applyDepth", 0]; };
if (isNil "EEM_captureSuspendUntil") then { missionNamespace setVariable ["EEM_captureSuspendUntil", 0]; };
if (isNil "EEM_seenOpIds") then { missionNamespace setVariable ["EEM_seenOpIds", []]; };
if (isNil "EEM_captureTimer") then { missionNamespace setVariable ["EEM_captureTimer", -1]; };
if (isNil "EEM_baseline") then { missionNamespace setVariable ["EEM_baseline", createHashMap]; };
if (isNil "EEM_debounceSec") then { missionNamespace setVariable ["EEM_debounceSec", 0.25]; };
if (isNil "EEM_maxOpsPerWindow") then { missionNamespace setVariable ["EEM_maxOpsPerWindow", 200]; };
if (isNil "EEM_outbox") then { missionNamespace setVariable ["EEM_outbox", []]; };
if (isNil "EEM_connected") then { missionNamespace setVariable ["EEM_connected", false]; };
if (isNil "EEM_inbox") then { missionNamespace setVariable ["EEM_inbox", []]; };
if (isNil "EEM_running") then { missionNamespace setVariable ["EEM_running", true]; };
if (isNil "EEM_kindsList") then { missionNamespace setVariable ["EEM_kindsList", ["Object", "Group", "Trigger", "Logic", "Waypoint", "Marker", "Layer"]]; };
// Verbose per-call tracing. Off by default: each line is a synchronous RPT write on the
// frame thread. The test build turns it on.
if (isNil "EEM_debug") then { missionNamespace setVariable ["EEM_debug", false]; };
// Remote `init` attributes carry SQF that runs on every collaborator's machine,
// so they are refused unless a session explicitly opts in (fn_attrAllowed).
if (isNil "EEM_allowInit") then { missionNamespace setVariable ["EEM_allowInit", false]; };
// The server has answered a join. Capture and presence stay off until then.
if (isNil "EEM_joined") then { missionNamespace setVariable ["EEM_joined", false]; };
if (isNil "EEM_capturingSince") then { missionNamespace setVariable ["EEM_capturingSince", -1]; };
if (isNil "EEM_rebaselinePending") then { missionNamespace setVariable ["EEM_rebaselinePending", false]; };
if (isNil "EEM_effectOps") then { missionNamespace setVariable ["EEM_effectOps", createHashMap]; };
if (isNil "EEM_entTouched") then { missionNamespace setVariable ["EEM_entTouched", createHashMap]; };
if (isNil "EEM_frags") then { missionNamespace setVariable ["EEM_frags", createHashMap]; };
// Display name and colour live in the profile so they survive a restart; the panel writes them.
if (isNil "EEM_displayName") then {
    private _pn = profileNamespace getVariable ["EEM_displayName", ""];
    if (_pn isEqualType "") then { if (_pn != "") then { missionNamespace setVariable ["EEM_displayName", _pn]; }; };
};
// The colour is stored as '#rrggbb' or '#rrggbbaa'; an [r,g,b] profile value is converted here.
if (isNil "EEM_myColor") then {
    private _pc = profileNamespace getVariable ["EEM_myColor", []];
    if (_pc isEqualType "") then {
        if (_pc != "") then { missionNamespace setVariable ["EEM_myColor", _pc]; };
    };
    if (_pc isEqualType []) then {
        if ((count _pc) >= 3) then {
            if ((_pc findIf { !(_x isEqualType 0) }) < 0) then {
                missionNamespace setVariable ["EEM_myColor", [_pc] call EEM_fnc_colorToHex];
            };
        };
    };
};
// User preferences persisted by fn_actPrefsSet; only a real boolean is honoured.
if (isNil "EEM_showPeers") then {
    private _pp = profileNamespace getVariable ["EEM_showPeers", true];
    if !(_pp isEqualType true) then { _pp = true; };
    missionNamespace setVariable ["EEM_showPeers", _pp];
};
if (isNil "EEM_toasts") then {
    private _pt = profileNamespace getVariable ["EEM_toasts", true];
    if !(_pt isEqualType true) then { _pt = true; };
    missionNamespace setVariable ["EEM_toasts", _pt];
};
if (isNil "EEM_mapMembers") then {
    private _pm = profileNamespace getVariable ["EEM_mapMembers", true];
    if !(_pm isEqualType true) then { _pm = true; };
    missionNamespace setVariable ["EEM_mapMembers", _pm];
};
if (isNil "EEM_pingSound") then {
    private _ps = profileNamespace getVariable ["EEM_pingSound", true];
    if !(_ps isEqualType true) then { _ps = true; };
    missionNamespace setVariable ["EEM_pingSound", _ps];
};
if (isNil "EEM_peerMaxBoxes") then { missionNamespace setVariable ["EEM_peerMaxBoxes", 30]; };
if (isNil "EEM_peerMaxDist") then { missionNamespace setVariable ["EEM_peerMaxDist", 2500]; };
// Edges of a bounding box, as index pairs into fn_peerItem's 8 corners.
if (isNil "EEM_boxEdges") then {
    missionNamespace setVariable ["EEM_boxEdges", [[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]]];
};
// Entities parked because their content (mod) is missing: uuid -> record.
if (isNil "EEM_missing") then { missionNamespace setVariable ["EEM_missing", createHashMap]; };
if (isNil "EEM_resumeToken") then { missionNamespace setVariable ["EEM_resumeToken", ""]; };

// Inside an Eden preview EEM stays passive (AGENTS.md §4.26): only defaults are filled, and the
// main-menu watcher, which can act on a launch intent, is not started.
if (((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true) && {!is3DEN}) then {
    diag_log "[EEM] preview: preInit inside the preview mission, EEM stays passive (the Eden session is mirrored in uiNamespace)";
} else {
    if ((diag_tickTime - (uiNamespace getVariable ["EEM_mainBeat", -100])) > 3) then {
        [] spawn EEM_fnc_mainButton;
    };
};
if (isNil "EEM_extState") then { missionNamespace setVariable ["EEM_extState", "unknown"]; };
diag_log "[EEM] preInit: defaults ready";
true
