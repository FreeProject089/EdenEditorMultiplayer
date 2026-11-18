    // Mirror what a return from an Eden preview needs into uiNamespace.
    //
    //   [force] call EEM_fnc_previewMirror  ->  true when written
    //
    // WHY uiNamespace: an Eden preview starts another mission, and the RPT of 0.4.8 shows that
    // the Eden mission namespace does not come back (after the preview, preInit printed its
    // first-run language line, the translation table and the extension state were rebuilt, and
    // EEM_connected read false). uiNamespace lives as long as the game process.
    //
    // Called once a second by fn_previewTick (from the pump) and, forced, by fn_previewSave when
    // Eden announces the preview. It stores the SAME hashmap references (identity maps, baseline):
    // no copy, so the cost is a dozen setVariable calls. The resume token stays in uiNamespace
    // only: it is bound to this process's clientId, so a copy on disk would be a dead credential.
    params [["_force", false]];
    if (!is3DEN) exitWith { false };
    // Only a namespace where init3DEN ran holds a session worth mirroring, and never during a
    // preview: the record taken at OnMissionPreview is the one the return needs.
    if (!(((missionNamespace getVariable ["EEM_edenInitAt", -1]) isEqualType 0) && {((missionNamespace getVariable ["EEM_edenInitAt", -1]) >= 0)})) exitWith { false };
    if ((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true) exitWith { false };
    private _now = diag_tickTime;
    if ((!(_force isEqualTo true)) && {((_now - (uiNamespace getVariable ["EEM_resumeAt", -10])) < 1)}) exitWith { false };
    uiNamespace setVariable ["EEM_resumeAt", _now];
    private _r = createHashMap;
    _r set ["at", _now];
    _r set ["sid", missionNamespace getVariable ["EEM_sessionId", ""]];
    _r set ["url", missionNamespace getVariable ["EEM_menuUrl", ""]];
    _r set ["cid", missionNamespace getVariable ["EEM_clientId", ""]];
    _r set ["joined", (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true];
    _r set ["lastApplied", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _r set ["branch", missionNamespace getVariable ["EEM_branch", "main"]];
    _r set ["title", missionNamespace getVariable ["EEM_sessionTitle", ""]];
    _r set ["tok", missionNamespace getVariable ["EEM_resumeToken", ""]];
    _r set ["tokSid", missionNamespace getVariable ["EEM_resumeSid", ""]];
    _r set ["tokCid", missionNamespace getVariable ["EEM_resumeCid", ""]];
    _r set ["world", worldName];
    _r set ["u2e", missionNamespace getVariable ["EEM_uuidToEden", createHashMap]];
    _r set ["base", missionNamespace getVariable ["EEM_baseline", createHashMap]];
    uiNamespace setVariable ["EEM_resume", _r];
    true
