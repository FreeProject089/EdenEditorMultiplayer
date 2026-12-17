    // Copy what a return from an Eden preview needs into uiNamespace, which outlives the
    // preview's fresh mission namespace (AGENTS.md §4.26).
    //   [force] call EEM_fnc_previewMirror  ->  true when written
    // Runs at 1 Hz from fn_previewTick, forced from fn_previewSave. Hashmaps are stored by
    // reference, not copied. The resume token is bound to this process's clientId, so it is
    // never written to disk.
    params [["_force", false]];
    if (!is3DEN) exitWith { false };
    // Only a namespace where init3DEN ran has a session to mirror, and never during a preview:
    // the record taken when the preview started is the one the return needs.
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
    // A New / Load not answered yet (fn_missionHold). If a preview replaces the mission namespace,
    // the hold went with it: the return then adopted the other mission as the session's baseline
    // and nobody was asked. Carried here, put back by fn_previewRestore.
    _r set ["missionChanged", missionNamespace getVariable ["EEM_missionChanged", ""]];
    uiNamespace setVariable ["EEM_resume", _r];
    true
