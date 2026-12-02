    // At most one run per frame for a per-frame handler (EachFrame pump, Draw3D).
    //   [key] call EEM_fnc_ehOnce  ->  true the first time this frame, false after
    // Stale copies of a handler (left by an earlier init3DEN run, e.g. across a preview) are
    // filtered by the handler generation in init3DEN, not here. So a repeat seen here comes from
    // the live handler: the engine ran the event twice within one diag_frameNo (seen on
    // 2026-11-30 when a dock tab opened). Only per-frame work goes through this filter: Eden
    // events such as OnSelectionChange legitimately fire twice in a frame and must all run.
    params [["_k", "", [""]]];
    private _f = diag_frameNo;
    private _was = uiNamespace getVariable [_k, -1];
    if (_was isEqualTo _f) exitWith {
        if (!((uiNamespace getVariable [_k + "_dup", false]) isEqualTo true)) then {
            uiNamespace setVariable [_k + "_dup", true];
            diag_log text format ["[EEM] frame: %1 ran twice in frame %2 (live handler, generation %3), the second run is skipped (logged once)", _k, _f, uiNamespace getVariable ["EEM_ehGen", -1]];
        };
        false
    };
    uiNamespace setVariable [_k, _f];
    true
