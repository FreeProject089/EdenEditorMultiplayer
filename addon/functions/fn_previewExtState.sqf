    // Read the extension's socket state without touching it.
    //   [] call EEM_fnc_previewExtState  ->  "up" | "down" | "stopped" | "unknown"
    // "up"      websocket open (the session membership may still be live)
    // "down"    the worker is reconnecting and will replay the last join with the resume token
    // "stopped" no worker: a connect is needed
    // "unknown" no extension, or a DLL without "state": a connect is needed
    // Unlike fn_extWsState there is no cache: after a preview the namespace may be new.
    private _r = "EEM" callExtension ["state", []];
    private _raw = "";
    if (_r isEqualType []) then {
        if ((count _r) > 0) then { _raw = _r select 0; };
    };
    if (!(_raw isEqualType "")) then { _raw = ""; };
    private _parts = _raw splitString "|";
    private _st = "unknown";
    if ((count _parts) > 0) then { _st = _parts select 0; };
    if (!(_st in ["up", "down", "stopped"])) then { _st = "unknown"; };
    _st
