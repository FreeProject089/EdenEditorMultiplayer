    // The extension's own view of its socket, read once, without touching it.
    //
    //   [] call EEM_fnc_previewExtState  ->  "up" | "down" | "stopped" | "unknown"
    //
    // "up"      the websocket is open (the membership it carried may still be live)
    // "down"    the worker thread is reconnecting by itself (it replays the last join with the
    //           resume token when the socket comes back)
    // "stopped" no worker: a connect is needed
    // "unknown" no extension, or an older DLL without "state": a connect is needed
    // Unlike fn_extWsState this has no 1 s cache and writes nothing: a return from a preview
    // must decide on the real state, not on a variable of a namespace that may be new.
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
