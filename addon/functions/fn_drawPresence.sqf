    // Runs inside the Draw3D event (unscheduled, per frame); self-throttled.
    if (diag_tickTime - (missionNamespace getVariable ["EEM_lastDraw", 0]) < 0.5) exitWith {};
    missionNamespace setVariable ["EEM_lastDraw", diag_tickTime];
    private _me = missionNamespace getVariable ["EEM_clientId", ""];
    {
        private _cid = "?";
        private _sel = [];
        private _cam = [];
        private _ed = "";
        private _nm = "?";
        if (_x isEqualType createHashMap) then {
            _cid = _x getOrDefault ["clientId", "?"];
            _nm = _x getOrDefault ["name", _cid];
            _sel = _x getOrDefault ["selection", []];
            _cam = _x getOrDefault ["camera", []];
            _ed = _x getOrDefault ["editing", ""];
        };
        if ((_cid != _me) && {(_cid isEqualType "")} && {_cid != ""}) then {
            private _pos = [0, 0, 0];
            if ((_cam isEqualType []) && {(count _cam) >= 1} && {( (_cam select 0) isEqualType [])} && {(count (_cam select 0)) == 3}) then {
                _pos = _cam select 0;
            };
            drawIcon3D ["#(argb,8,8,3)color(0.2,0.8,1,1)", [1, 1, 1, 1], _pos, 1, 1, 0, ("EEM " + ([_nm] call EEM_fnc_shortId)), 1, 0.035, "RobotoCondensed"];
            if ((_ed isEqualType "") && {_ed != ""}) then {
                private _ent = [_ed] call EEM_fnc_edenOfUuid;
                if (!isNull _ent) then {
                    private _ep = [_ent, "position"] call EEM_fnc_getAttr;
                    if ((_ep isEqualType []) && {(count _ep) == 3}) then {
                        drawIcon3D ["#(argb,8,8,3)color(1,0.6,0,1)", [1, 1, 1, 1], _ep, 1.2, 1.2, 0, "editing", 1, 0.03, "RobotoCondensed"];
                    };
                };
            };
            if ((_sel isEqualType []) && {(count _sel) > 0} && {(count _sel) <= 20}) then {
                {
                    private _sent = [_x] call EEM_fnc_edenOfUuid;
                    if (!isNull _sent) then {
                        private _sp = [_sent, "position"] call EEM_fnc_getAttr;
                        if ((_sp isEqualType []) && {(count _sp) == 3}) then {
                            drawIcon3D ["#(argb,8,8,3)color(0.5,1,0.5,0.8)", [1, 1, 1, 1], _sp, 0.7, 0.7, 0, "", 0, 0.03, "RobotoCondensed"];
                        };
                    };
                } forEach _sel;
            };
        };
    } forEach (missionNamespace getVariable ["EEM_presenceCache", []]);
