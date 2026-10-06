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
    // Account for the link in the connection baseline so captureConns does not
    // echo it back (same key shape as connKeys).
    if (missionNamespace getVariable ["EEM_connReady", false]) then {
        private _kv = [(_payload get "connection"), (_payload get "from"), (_payload get "to")] call EEM_fnc_connKey;
        private _cb = missionNamespace getVariable ["EEM_connBaseline", createHashMap];
        _cb set [(_kv select 0), [(_kv select 1), (_kv select 2), (_kv select 3)]];
        missionNamespace setVariable ["EEM_connBaseline", _cb];
    };
