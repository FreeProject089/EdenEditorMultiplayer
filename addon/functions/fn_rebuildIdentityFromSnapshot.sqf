    params ["_snapshotState"];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _live = keys _u2e;
    {
        private _ent = [_x] call EEM_fnc_edenOfUuid;
        if (isNull _ent) then { [_x] call EEM_fnc_forgetEntity; };
    } forEach _live;
