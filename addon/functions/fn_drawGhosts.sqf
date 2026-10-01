    // Draw3D: the ghosts of what other users are dragging right now (K7).
    //
    // Every frame, unscheduled, so no lookups and no config reads: onLiveState
    // resolved everything into positions and corners. Per ghost, in the peer's
    // colour: the box outline at the streamed transform (or a dot past the box
    // budget) and a line from where the local entity really is to the ghost; the
    // peer's name above the first one. A set not refreshed for 1.5 s is not drawn
    // (liveSweep removes it) and fades over the last 0.5 s.
    // EEM_showPeers = false draws nothing. At most 24 outlines per frame.
    if (!(missionNamespace getVariable ["EEM_showPeers", true])) exitWith { false };
    private _g = missionNamespace getVariable ["EEM_ghosts", createHashMap];
    if ((count _g) == 0) exitWith { false };
    private _now = diag_tickTime;
    private _edges = missionNamespace getVariable ["EEM_boxEdges", []];
    private _boxLeft = 24;
    private _tex = "\a3\ui_f\data\map\markers\military\dot_ca.paa";
    {
        private _rec = _y;
        private _age = _now - (_rec getOrDefault ["seen", 0]);
        if (_age <= 1.5) then {
            private _col = +(_rec get "col");
            private _fade = 1;
            if (_age > 1) then { _fade = (1.5 - _age) / 0.5; };
            _col set [3, ((_col select 3) * 0.85 * _fade)];
            private _name = _rec get "name";
            private _first = true;
            {
                private _pos = _x select 0;
                private _cs = _x select 1;
                private _rp = _x select 2;
                if (((count _cs) == 8) && {_boxLeft > 0}) then {
                    _boxLeft = _boxLeft - 1;
                    {
                        drawLine3D [(_cs select (_x select 0)), (_cs select (_x select 1)), _col];
                    } forEach _edges;
                } else {
                    drawIcon3D [_tex, _col, _pos, 0.6, 0.6, 0, "", 0, 0.03, "RobotoCondensed", "center"];
                };
                if ((count _rp) == 3) then { drawLine3D [_rp, _pos, _col]; };
                if (_first) then {
                    drawIcon3D ["", _col, _pos, 0, 0, 0, _name, 2, 0.03, "RobotoCondensed", "center"];
                    _first = false;
                };
            } forEach (_rec get "items");
        };
    } forEach _g;
    true
