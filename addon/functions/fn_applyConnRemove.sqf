    params ["_payload"];
    private _from = [(_payload get "from")] call EEM_fnc_edenOfUuid;
    private _to = [(_payload get "to")] call EEM_fnc_edenOfUuid;
    if (isNull _from || {isNull _to}) exitWith {
        diag_log text format ["[EEM] applyConnRemove SKIP from=%1 to=%2 (an endpoint is unresolved)", (_payload get "from"), (_payload get "to")];
    };
    remove3DENConnection [_payload get "connection", [_from], _to];
