    // Eden is about to start a preview (Play / Play in multiplayer).
    //
    //   [source] call EEM_fnc_previewSave
    //
    // Called by the scripted OnMissionPreview handler (init3DEN) and by the config one
    // (Cfg3DEN >> EventHandlers >> EEM >> onMissionPreview); either may be the one that exists,
    // so this is idempotent. What it does:
    //   * flushes a capture that may still be waiting for its debounce, so nothing made in
    //     the last quarter second is lost when the Eden mission goes away;
    //   * mirrors the session state to uiNamespace (fn_previewMirror, forced);
    //   * raises EEM_previewActive, read by fn_previewEnsure on the way back and by the
    //     OnMissionNew / OnMissionLoad handlers (no identity reset for a preview round trip).
    // The extension is NOT told anything: its socket thread keeps the membership alive on its
    // own (it answers the server's pings and pings every 25 s), and the frames that arrive
    // meanwhile wait in its inbox.
    params [["_src", "?", [""]]];
    if (!is3DEN) exitWith {
        diag_log text format ["[EEM] preview: start signal from %1 outside Eden, nothing saved", _src];
        false
    };
    // Both handlers (scripted and config) may fire: the second one only mirrors again.
    if ((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true) then {
        diag_log text format ["[EEM] preview: start signal from %1 again, the first record is kept", _src];
    };
    if ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) then {
        ["previewStart"] call EEM_fnc_captureNow;
    };
    [true] call EEM_fnc_previewMirror;
    uiNamespace setVariable ["EEM_previewActive", true];
    uiNamespace setVariable ["EEM_previewAt", diag_tickTime];
    private _r = uiNamespace getVariable ["EEM_resume", createHashMap];
    diag_log text format ["[EEM] preview: start (%1) session=%2 joined=%3 lastApplied=%4 identities=%5 - EEM is passive until Eden is back", _src, _r getOrDefault ["sid", ""], _r getOrDefault ["joined", false], _r getOrDefault ["lastApplied", 0], count (_r getOrDefault ["u2e", createHashMap])];
    true
