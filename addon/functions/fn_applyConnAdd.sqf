    params ["_payload"];
    private _from = [(_payload get "from")] call EEM_fnc_edenOfUuid;
    private _to = [(_payload get "to")] call EEM_fnc_edenOfUuid;
    if (isNull _from || {isNull _to}) exitWith {
        // Park until endpoints arrive
        // (replayed by fn_replayParked after every remote create; bounded)
        private _parked = missionNamespace getVariable ["EEM_parkedConns", []];
        if ((count _parked) < 200) then { _parked pushBack _payload; };
        missionNamespace setVariable ["EEM_parkedConns", _parked];
    };
    add3DENConnection [_payload get "connection", [_from], _to];
