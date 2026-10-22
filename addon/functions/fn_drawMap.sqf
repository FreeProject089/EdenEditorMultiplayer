    // Draw event of the Eden 2D map (installed by pingInit): the other members and the pings.
    //
    //   members: an arrow at the camera position pointing where they look, their name in their
    //            colour, their selection as small dots. Grey when on another branch / detached.
    //            Switch: "Show members on map" (EEM_mapMembers).
    //   pings:   a pulsing circle in the sender's colour and the sender's name, always drawn.
    //
    // Cheap: the members are resolved by mapBuild at most twice a second; per frame this only
    // issues draw calls (<= 16 arrows + 192 dots + <= 12 circles).
    params [["_map", controlNull, [controlNull]]];
    if (isNull _map) exitWith { false };
    private _now = diag_tickTime;
    private _arrow = "\a3\ui_f\data\map\markers\military\arrow_ca.paa";
    private _dot = "\a3\ui_f\data\map\markers\military\dot_ca.paa";
    private _m = [];
    private _mcol = [1, 1, 1, 1];
    if (missionNamespace getVariable ["EEM_mapMembers", true]) then {
        if ((_now - (missionNamespace getVariable ["EEM_mapAt", -10])) > 0.5) then {
            missionNamespace setVariable ["EEM_mapAt", _now];
            call EEM_fnc_mapBuild;
        };
        {
            _m = _x;
            _mcol = _m select 1;
            _map drawIcon [_arrow, _mcol, (_m select 2), 24, 24, (_m select 3), (_m select 0), 2, 0.05, "RobotoCondensed", "right"];
            {
                _map drawIcon [_dot, _mcol, _x, 9, 9, 0, "", 0];
            } forEach (_m select 4);
        } forEach (missionNamespace getVariable ["EEM_mapDraw", []]);
    };
    private _pings = missionNamespace getVariable ["EEM_pings", []];
    private _k = (ctrlMapScale _map) * 2000;
    private _left = 12;
    private _col = [1, 1, 1, 1];
    private _ringCol = [1, 1, 1, 1];
    {
        private _p = _x;
        private _end = _p select 7;
        if ((_now < _end) && {_left > 0}) then {
            _left = _left - 1;
            private _ph = ((_now - (_p select 6)) * 1.25) mod 1;
            private _fade = (_end - _now) min 1;
            _col = +(_p select 3);
            _col set [3, _fade];
            private _r = (_k * (0.3 + (0.7 * _ph))) max 8;
            _ringCol = +_col;
            _ringCol set [3, (_fade * (1 - _ph))];
            _map drawEllipse [(_p select 4), _r, _r, 0, _ringCol, ""];
            _map drawIcon [_dot, _col, (_p select 4), 14, 14, 0, (_p select 2), 2, 0.05, "RobotoCondensed", "right"];
        };
    } forEach _pings;
    true
