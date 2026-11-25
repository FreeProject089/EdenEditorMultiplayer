    // Applies a remote connection.remove, and drops it from the connection baseline
    // so the capture does not report it back as a local change.
    params ["_payload"];
    private _from = [(_payload get "from")] call EEM_fnc_edenAny;
    private _to = [(_payload get "to")] call EEM_fnc_edenAny;
    if (!([_from] call EEM_fnc_entAlive) || {!([_to] call EEM_fnc_entAlive)}) exitWith {
        diag_log text format ["[EEM] applyConnRemove SKIP from=%1 to=%2 (an endpoint is unresolved)", (_payload get "from"), (_payload get "to")];
    };
    remove3DENConnection [_payload get "connection", [_from], _to];
    if (missionNamespace getVariable ["EEM_connReady", false]) then {
        private _kv = [(_payload get "connection"), (_payload get "from"), (_payload get "to")] call EEM_fnc_connKey;
        private _cb = missionNamespace getVariable ["EEM_connBaseline", createHashMap];
        _cb deleteAt (_kv select 0);
        missionNamespace setVariable ["EEM_connBaseline", _cb];
    };
