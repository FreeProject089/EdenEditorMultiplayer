    params ["_uuid"];
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _found = [];
    {
        // HashMap forEach: _x = key (edenId string), _y = value (rec array).
        // (Proven by live traffic: the encoder's format['"%1":%2',_x,_y]
        // emits "key":value.)
        private _rec = _y;
        if ((_rec isEqualType []) && {(count _rec) >= 5} && {((_rec select 0) == _uuid)}) exitWith {
            _found = [_rec select 2, _rec select 4];
        };
    } forEach _base;
    _found
