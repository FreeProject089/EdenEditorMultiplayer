    // presence.state: keep the raw list (the panel reads it) and precompute the draw data.
    //   [clients] call EEM_fnc_onPresenceState
    params ["_clients"];
    // Names and branch names are other members' words: cleaned once here, in the shared rows, before
    // the panel, the 3D labels or the log read them (fn_netText; the server bounds them too).
    if (_clients isEqualType []) then {
        {
            if (_x isEqualType createHashMap) then {
                // Only strings are cleaned; a name or branch left empty is removed, so the usual
                // fallbacks apply (the clientId as the name, "main" as the branch).
                private _pRow = _x;
                {
                    private _fk = _x select 0;
                    private _fv = _pRow getOrDefault [_fk, 0];
                    if (_fv isEqualType "") then {
                        _fv = [_fv, _x select 1] call EEM_fnc_netText;
                        if (_fv == "") then { _pRow deleteAt _fk; } else { _pRow set [_fk, _fv]; };
                    };
                } forEach [["name", 48], ["branch", 40]];
            };
        } forEach _clients;
    };
    missionNamespace setVariable ["EEM_presenceCache", _clients];
    // A malformed list is ignored rather than allowed to throw in the network handler.
    if (_clients isEqualType []) then {
        // Every presence.update of this client comes back as a presence.state. When nothing
        // about the other members changed, the draw data is only refreshed once a second.
        private _meB = missionNamespace getVariable ["EEM_clientId", ""];
        private _othersKey = str (_clients select { !((_x isEqualType createHashMap) && {(_x getOrDefault ["clientId", ""]) isEqualTo _meB}) });
        private _lastB = missionNamespace getVariable ["EEM_presBuildLast", ["", -100]];
        if ((_othersKey isEqualTo (_lastB select 0)) && {(diag_tickTime - (_lastB select 1)) < 1}) then {
            missionNamespace setVariable ["EEM_presBuildSkipped", (missionNamespace getVariable ["EEM_presBuildSkipped", 0]) + 1];
        } else {
            missionNamespace setVariable ["EEM_presBuildLast", [_othersKey, diag_tickTime]];
            [_clients] call EEM_fnc_presenceBuild;
        };
    } else {
        diag_log "[EEM] onPresenceState: clients is not a list, ignored";
    };
    // Sync check (dock, Settings): what this client really received per member, logged
    // every 10 s so a one-way presence shows in the RPT.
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
