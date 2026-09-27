    params ["_payload"];
    private _from = [(_payload get "from")] call EEM_fnc_edenOfUuid;
    private _to = [(_payload get "to")] call EEM_fnc_edenOfUuid;
    if (isNull _from || {isNull _to}) exitWith {};
    remove3DENConnection [_payload get "connection", [_from], _to];
