    // Per-frame part of the preview round trip (called by fn_pump, unscheduled).
    //
    //   call EEM_fnc_previewTick
    //
    // * a heartbeat of the pump in uiNamespace (evidence: a beat that stops is a dead runtime);
    // * the 1 Hz mirror of the session state (fn_previewMirror);
    // * after a resume: once joined and the inbox is drained, ONE verify (digest at
    //   lastApplied). A mismatch starts the existing heal (fn_healStart via sync.mismatch), so
    //   the scene converges to the server even if frames were dropped while nobody polled.
    uiNamespace setVariable ["EEM_pumpBeat", diag_tickTime];
    [false] call EEM_fnc_previewMirror;
    private _va = missionNamespace getVariable ["EEM_resumeVerifyAt", -1];
    if (!(_va isEqualType 0)) exitWith { false };
    if (_va < 0) exitWith { false };
    if (diag_tickTime < _va) exitWith { false };
    if (!((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)) exitWith {
        if ((diag_tickTime - _va) > 60) then {
            missionNamespace setVariable ["EEM_resumeVerifyAt", -1];
            diag_log "[EEM] preview: still not in the session 60 s after the resume, verify abandoned (press Connect to rejoin)";
        };
        false
    };
    if ((count (missionNamespace getVariable ["EEM_inbox", []])) > 0) exitWith { false };
    if ((count (missionNamespace getVariable ["EEM_resyncQueue", []])) > 0) exitWith { false };
    if (missionNamespace getVariable ["EEM_rebaselinePending", false]) exitWith { false };
    missionNamespace setVariable ["EEM_resumeVerifyAt", -1];
    diag_log text format ["[EEM] preview: resumed and drained at rev %1, verify sent (a mismatch starts the heal)", missionNamespace getVariable ["EEM_lastApplied", 0]];
    [] call EEM_fnc_sendVerify;
    true
