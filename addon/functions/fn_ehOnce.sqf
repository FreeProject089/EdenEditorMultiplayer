    // At most one run per frame for a handler that may exist twice.
    //
    //   [key] call EEM_fnc_ehOnce  ->  true the first time this frame, false after
    //
    // A return to Eden from a preview re-arms the EEM runtime (fn_previewEnsure). Mission event
    // handlers and spawned loops are measured dead after a preview (RPT 0.4.8: the main-menu
    // watcher, a while-true loop, stopped at "Starting mission"), but whether Eden's own
    // 3DEN handlers and the display 313 handlers survive is NOT measured. If they do, the
    // re-armed copy and the old one both fire: this keeps the second one silent. The first
    // duplicate of a key is logged once, so the next RPT says which handlers survived.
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
