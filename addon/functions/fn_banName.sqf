    // The name of someone kept out of the session (lobby.state bans), else their client id.
    //   [clientId] call EEM_fnc_banName  ->  string
    params [["_cid", "", [""]]];
    private _n = _cid;
    {
        if ((_x isEqualType createHashMap) && {(_x getOrDefault ["clientId", ""]) isEqualTo _cid}) then {
            private _nm = _x getOrDefault ["name", ""];
            if ((_nm isEqualType "") && {_nm != ""}) then { _n = _nm; };
        };
    } forEach (missionNamespace getVariable ["EEM_lobbyBans", []]);
    _n
