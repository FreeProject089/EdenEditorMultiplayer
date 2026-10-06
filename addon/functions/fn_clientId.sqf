    // The client id of THIS game process, made once and kept for the process.
    //
    //   call EEM_fnc_clientId  ->  "ent_" + 16 hex
    //
    // Two Arma instances on one PC share ONE profile, so nothing that identifies a
    // client may live in profileNamespace (the display name and colour may: they
    // are the person's, not the process's). The id comes from the extension
    // ("instance": process id + clock + performance counter), so two games started
    // in the same millisecond still differ; without the DLL it falls back to a
    // random id. uiNamespace outlives a mission change, so main menu and Eden of
    // one process agree, and a second process never does.
    private _c = uiNamespace getVariable ["EEM_instanceId", ""];
    if (!(_c isEqualType "")) then { _c = ""; };
    if (_c == "") then {
        private _r = "EEM" callExtension ["instance", []];
        if (_r isEqualType []) then {
            if ((count _r) > 0) then { _c = _r select 0; };
        };
        if (!(_c isEqualType "")) then { _c = ""; };
        if ((count _c) != 20) then { _c = call EEM_fnc_newUuid; };
        uiNamespace setVariable ["EEM_instanceId", _c];
        diag_log text format ["[EEM] clientId: %1 (per process, not stored in the profile)", _c];
    };
    _c
