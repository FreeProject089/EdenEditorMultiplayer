    // At most one run per frame for a handler that may exist twice.
    //   [key] call EEM_fnc_ehOnce  ->  true the first time this frame, false after
    // Returning from a preview re-arms the runtime (see AGENTS.md §4.26). Whether Eden's
    // own 3DEN and display 313 handlers survive the preview is unknown; if they do, both
    // copies fire and this silences the second. The first duplicate per key is logged.
    params [["_k", "", [""]]];
    private _f = diag_frameNo;
    private _was = uiNamespace getVariable [_k, -1];
    if (_was isEqualTo _f) exitWith {
        if (!((uiNamespace getVariable [_k + "_dup", false]) isEqualTo true)) then {
            uiNamespace setVariable [_k + "_dup", true];
            diag_log text format ["[EEM] preview: handler %1 fired twice in one frame (a copy survived the preview), the second call is skipped", _k];
        };
        false
    };
    uiNamespace setVariable [_k, _f];
    true
