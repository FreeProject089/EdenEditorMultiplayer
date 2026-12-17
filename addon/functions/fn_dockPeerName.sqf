    // The display name of a session member from the presence frame.
    //   [clientId] call EEM_fnc_dockPeerName  ->  name, or the id when unknown
    if ((count _this) < 1) exitWith { "?" };
    private _cid = _this select 0;
    private _n = _cid;
    {
        if ((_x isEqualType createHashMap) && {(_x getOrDefault ["clientId", ""]) isEqualTo _cid}) then { _n = _x getOrDefault ["name", _cid]; };
    } forEach (missionNamespace getVariable ["EEM_presenceCache", []]);
    _n
