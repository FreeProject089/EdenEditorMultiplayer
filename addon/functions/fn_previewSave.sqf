    // Eden is about to start a preview: flush the pending capture, mirror the session to
    // uiNamespace and raise EEM_previewActive (AGENTS.md §4.26).
    //   [source] call EEM_fnc_previewSave  ->  true (false outside Eden)
    // Called by both the scripted and the config OnMissionPreview handler, so it is idempotent.
    // The extension is left alone: its socket thread keeps the membership alive and queues frames.
    params [["_src", "?", [""]]];
    if (!is3DEN) exitWith {
        diag_log text format ["[EEM] preview: start signal from %1 outside Eden, nothing saved", _src];
        false
    };
    if ((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true) then {
        diag_log text format ["[EEM] preview: start signal from %1 again, the first record is kept", _src];
    };
    if ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) then {
        ["previewStart"] call EEM_fnc_captureNow;
    };
    [true] call EEM_fnc_previewMirror;
    uiNamespace setVariable ["EEM_previewActive", true];
    uiNamespace setVariable ["EEM_previewAt", diag_tickTime];
    // The extension refuses server.start, tunnel.*, hosting.mode and app.open while a preview runs: scripts
    // synced into the mission run then, and have no business starting servers or programs. A speed bump,
    // not a wall: mission code shares this VM and can lower it (extension/EEM_EXTENSION_SPEC.md).
    "EEM" callExtension ["preview.state", ["1"]];
    uiNamespace setVariable ["EEM_extPreview", true];
    private _r = uiNamespace getVariable ["EEM_resume", createHashMap];
    diag_log text format ["[EEM] preview: start (%1) session=%2 joined=%3 lastApplied=%4 identities=%5 - EEM is passive until Eden is back", _src, _r getOrDefault ["sid", ""], _r getOrDefault ["joined", false], _r getOrDefault ["lastApplied", 0], count (_r getOrDefault ["u2e", createHashMap])];
    true
