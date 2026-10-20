    // Draw3D: what the other Eden users are doing, live (K3).
    //
    // Runs EVERY frame inside the Draw3D event (unscheduled), so it does no lookups
    // and no config reads: fn_presenceBuild resolved everything into positions when
    // the presence frame arrived. Per peer, all in that peer's colour (K6):
    //   * a camera marker at their eye, the name label and a view cone
    //   * a bounding-box outline (or, past the box budget, a ring) on every entity
    //     they have selected, with a small name tag on the first one
    //   * an "editing" badge on the entity they are editing
    // and all of it fades out when the peer has been silent for more than 5 s, BUT ONLY with
    // the setting EEM_presenceActiveOnly ("Show others only while they edit"). By default
    // fn_presenceBuild keeps `seen` fresh, so every peer of the frame is drawn all the time.
    //
    // Cheap by construction: at most EEM_peerMaxBoxes outlines (12 lines each) per
    // frame across all peers, the rest degrade to one icon; boxes further than
    // EEM_peerMaxDist are skipped. EEM_showPeers = false draws nothing at all.
    // The throttle this function used to have (one draw per 0.5 s) made every
    // marker flicker at 2 Hz, because a Draw3D primitive lives for one frame only.
    if (!(missionNamespace getVariable ["EEM_showPeers", true])) exitWith { false };
    private _peers = missionNamespace getVariable ["EEM_peerDraw", createHashMap];
    private _lockDraw = missionNamespace getVariable ["EEM_lockDraw", []];
    if (((count _peers) == 0) && {(count _lockDraw) == 0}) exitWith { false };
    private _now = diag_tickTime;
    private _eye = ASLToAGL (getPosASL get3DENCamera);
    private _boxLeft = missionNamespace getVariable ["EEM_peerMaxBoxes", 30];
    private _maxDist = missionNamespace getVariable ["EEM_peerMaxDist", 2500];
    private _edges = missionNamespace getVariable ["EEM_boxEdges", []];
    private _tex = "\a3\ui_f\data\map\markers\military\dot_ca.paa";
    {
        private _p = _y;
        private _age = _now - (_p getOrDefault ["seen", _now]);
        if (_age <= 5) then {
            private _col = +(_p get "col");
            private _fade = 1;
            if (_age > 3) then { _fade = (5 - _age) / 2; };
            _col set [3, ((_col select 3) * _fade)];
            private _name = _p get "name";
            private _cone = _p getOrDefault ["cam", []];
            if ((count _cone) == 5) then {
                private _apex = _cone select 0;
                drawIcon3D [_tex, _col, _apex, 0.8, 0.8, 0, _name, 2, 0.035, "RobotoCondensed", "center"];
                for "_i" from 1 to 4 do {
                    drawLine3D [_apex, (_cone select _i), _col];
                    private _nx = _i + 1;
                    if (_nx > 4) then { _nx = 1; };
                    drawLine3D [(_cone select _i), (_cone select _nx), _col];
                };
            };
            private _first = true;
            {
                private _pos = _x select 0;
                private _cs = _x select 1;
                private _boxed = false;
                if (((count _cs) == 8) && {_boxLeft > 0} && {((_eye distance _pos) < _maxDist)}) then {
                    _boxed = true;
                    _boxLeft = _boxLeft - 1;
                    {
                        drawLine3D [(_cs select (_x select 0)), (_cs select (_x select 1)), _col];
                    } forEach _edges;
                };
                if (!_boxed) then {
                    drawIcon3D [_tex, _col, _pos, 0.6, 0.6, 0, "", 0, 0.03, "RobotoCondensed", "center"];
                };
                if (_first) then {
                    drawIcon3D ["", _col, _pos, 0, 0, 0, _name, 2, 0.03, "RobotoCondensed", "center"];
                    _first = false;
                };
            } forEach (_p getOrDefault ["sel", []]);
            private _ep = _p getOrDefault ["editPos", []];
            if ((count _ep) == 3) then {
                private _bp = [_ep select 0, _ep select 1, (_ep select 2) + 1.5];
                drawIcon3D [_tex, _col, _bp, 1, 1, 0, (_p get "editText"), 2, 0.035, "RobotoCondensed", "center"];
            };
        };
    } forEach _peers;
    // Lock badges: an entity another user holds a lock on, in the OWNER's colour
    // (EEM_lockDraw is built once per lock.state by fn_onLockState). A hash lookup and
    // one position read per lock, capped at 16 per frame.
    private _lockLeft = 16;
    {
        if (_lockLeft > 0) then {
            private _le = [(_x select 0)] call EEM_fnc_edenOfUuid;
            if ((!isNull _le) && {_le isEqualType objNull}) then {
                private _lp = ASLToAGL (getPosWorld _le);
                if ((_eye distance _lp) < _maxDist) then {
                    _lockLeft = _lockLeft - 1;
                    drawIcon3D [_tex, (_x select 1), [(_lp select 0), (_lp select 1), ((_lp select 2) + 2.2)], 0.9, 0.9, 0, (_x select 2), 2, 0.035, "RobotoCondensed", "center"];
                };
            };
        };
    } forEach _lockDraw;
    true
