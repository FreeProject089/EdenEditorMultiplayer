    // Per-frame preview bookkeeping, called by fn_pump: pump heartbeat (a stopped beat means a
    // dead runtime), 1 Hz session mirror, and one verify after a resume once joined and drained.
    //   [] call EEM_fnc_previewTick  ->  true on the frame the verify is sent
    // A digest mismatch starts the heal, so frames dropped during the preview are recovered.
    uiNamespace setVariable ["EEM_pumpBeat", diag_tickTime];
    // Back in Eden: the extension's hosting and app commands work again (raised by fn_previewSave). Only once
    // fn_previewResume has cleared EEM_previewActive: the frames Eden still draws between OnMissionPreview and
    // the mission start must not lower it.
    if (((uiNamespace getVariable ["EEM_extPreview", false]) isEqualTo true) && {!((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true)}) then {
        uiNamespace setVariable ["EEM_extPreview", false];
        "EEM" callExtension ["preview.state", ["0"]];
        diag_log "[EEM] preview: back in Eden, the extension accepts hosting and app commands again";
    };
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
