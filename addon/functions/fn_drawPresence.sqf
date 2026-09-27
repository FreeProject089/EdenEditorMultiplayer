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
        private _col = [0.2, 0.8, 1];
        if (_x isEqualType createHashMap) then {
            _cid = _x getOrDefault ["clientId", "?"];
            _nm = _x getOrDefault ["name", _cid];
            _sel = _x getOrDefault ["selection", []];
            _cam = _x getOrDefault ["camera", []];
            _ed = _x getOrDefault ["editing", ""];
            // Each peer is drawn in THEIR colour, so "who is that marker" is
            // answerable at a glance. The fallback is the pre-colour cyan, which
            // stays distinct from the amber "editing" dot and the green selection
            // halo for a peer whose frame predates the field.
            if ((_x getOrDefault ["color", []]) isEqualType []) then {
                if ((count (_x getOrDefault ["color", []])) == 3) then { _col = _x getOrDefault ["color", []]; };
            };
        };
        if ((_cid != _me) && {(_cid isEqualType "")} && {_cid != ""}) then {
            private _pos = [0, 0, 0];
            if ((_cam isEqualType []) && {(count _cam) >= 1} && {( (_cam select 0) isEqualType [])} && {(count (_cam select 0)) == 3}) then {
                _pos = _cam select 0;
            };
            // drawIcon3D takes the colour inside a #(argb,...) texture string, so
            // it is formatted rather than passed as an array.
            private _rgb = format ["%1,%2,%3,1", _col select 0, _col select 1, _col select 2];
            drawIcon3D ["#(argb,8,8,3)color(" + _rgb + ")", [1, 1, 1, 1], _pos, 1, 1, 0, ("EEM " + ([_nm] call EEM_fnc_shortId)), 1, 0.035, "RobotoCondensed"];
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
                // Their selection is drawn in THEIR colour, not a fixed green.
                //
                // The green halo was a placeholder for "someone else's
                // selection", which answers "is anybody here" but not "which one".
                // Colour is already in the presence frame and is already used
                // for the name marker, so the selection is the same signal in a
                // second place - and the two cannot disagree, because both read
                // the same _col.
                {
                    private _sent = [_x] call EEM_fnc_edenOfUuid;
                    if (!isNull _sent) then {
                        private _sp = [_sent, "position"] call EEM_fnc_getAttr;
                        if ((_sp isEqualType []) && {(count _sp) == 3}) then {
                            private _srgb = format ["%1,%2,%3,0.8", _col select 0, _col select 1, _col select 2];
                            drawIcon3D ["#(argb,8,8,3)color(" + _srgb + ")", [1, 1, 1, 1], _sp, 0.9, 0.9, 0, "", 0, 0.035, "RobotoCondensed"];
                        };
                    };
                } forEach _sel;
            };
        };
    } forEach (missionNamespace getVariable ["EEM_presenceCache", []]);
