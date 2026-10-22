    params ["_clients"];
    // The raw list stays available (the panel reads it as-is)...
    missionNamespace setVariable ["EEM_presenceCache", _clients];
    // ...and the draw side gets its precomputed form (K3). A malformed list is
    // ignored rather than allowed to throw inside the network handler.
    if (_clients isEqualType []) then {
        [_clients] call EEM_fnc_presenceBuild;
    } else {
        diag_log "[EEM] onPresenceState: clients is not a list, ignored";
    };
    // Sync check (dock, Settings): what presence this client really received, per member,
    // and one RPT line per member every 10 s so a one-way presence shows in the log.
    if (_clients isEqualType []) then {
        private _rx = missionNamespace getVariable ["EEM_presRx", createHashMap];
        private _meRx = missionNamespace getVariable ["EEM_clientId", ""];
        private _nowRx = diag_tickTime;
        private _lineRx = "";
        {
            if (_x isEqualType createHashMap) then {
                private _cidRx = _x getOrDefault ["clientId", ""];
                if ((_cidRx isEqualType "") && {_cidRx != ""} && {_cidRx != _meRx}) then {
                    private _nmRx = _x getOrDefault ["name", _cidRx];
                    private _brRx = _x getOrDefault ["branch", "main"];
                    private _oldRx = _rx getOrDefault [_cidRx, []];
                    private _nRx = 0;
                    private _logAt = -100;
                    if ((count _oldRx) >= 5) then { _nRx = _oldRx select 3; _logAt = _oldRx select 4; };
                    _nRx = _nRx + 1;
                    if ((_nowRx - _logAt) >= 10) then {
                        _logAt = _nowRx;
                        _lineRx = format ["[EEM] presence: rx from %1 branch=%2 frames=%3", _nmRx, _brRx, _nRx];
                        diag_log text _lineRx;
                    };
                    _rx set [_cidRx, [_nmRx, _brRx, _nowRx, _nRx, _logAt]];
                };
            };
        } forEach _clients;
        missionNamespace setVariable ["EEM_presRx", _rx];
        missionNamespace setVariable ["EEM_presRxAt", _nowRx];
        missionNamespace setVariable ["EEM_presRxCount", count _clients];
    };
