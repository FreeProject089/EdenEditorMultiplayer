    // Draw3D: the active pings, in the sender's colour.
    //
    // Per ping: a ring on the ground that pulses (16 line segments, radius scaled with the
    // distance so it stays readable far away), an icon above it that breathes, and the label
    // "<name> - <distance> m". The last second fades out. At most 12 pings per frame; expired
    // ones are pruned once per second, not per frame. EEM_showPeers does not hide pings: a
    // call for attention is meant to be seen.
    private _list = missionNamespace getVariable ["EEM_pings", []];
    if ((count _list) == 0) exitWith { false };
    private _now = diag_tickTime;
    if (_now > (missionNamespace getVariable ["EEM_pingPruneAt", 0])) then {
        _list = _list select { (_x select 7) > _now };
        missionNamespace setVariable ["EEM_pings", _list];
        missionNamespace setVariable ["EEM_pingPruneAt", _now + 1];
    };
    private _eye = ASLToAGL (getPosASL get3DENCamera);
    private _tex = "\a3\ui_f\data\map\markers\military\dot_ca.paa";
    private _left = 12;
    private _col = [1, 1, 1, 1];
    private _txt = "";
    private _nm = "";
    private _rd = 0;
    {
        private _p = _x;
        private _end = _p select 7;
        if ((_now < _end) && {_left > 0}) then {
            _left = _left - 1;
            private _pos = _p select 4;
            private _dist = _eye distance _pos;
            private _ph = ((_now - (_p select 6)) * 1.25) mod 1;
            private _fade = (_end - _now) min 1;
            _col = +(_p select 3);
            _col set [3, _fade];
            private _scale = (_dist / 60) max 1;
            private _r = (0.6 + (_ph * 2.4)) * _scale;
            private _ringCol = +_col;
            _ringCol set [3, (_fade * (1 - _ph))];
            private _prev = [((_pos select 0) + _r), (_pos select 1), (_pos select 2)];
            private _next = _prev;
            for "_i" from 1 to 16 do {
                private _a = _i * 22.5;
                _next = [((_pos select 0) + (_r * (cos _a))), ((_pos select 1) + (_r * (sin _a))), (_pos select 2)];
                drawLine3D [_prev, _next, _ringCol];
                _prev = _next;
            };
            private _sz = 1 + (0.25 * (sin (_ph * 360)));
            _nm = _p select 2;
            _rd = round _dist;
            _txt = format ["%1 - %2 m", _nm, _rd];
            drawIcon3D [_tex, _col, [(_pos select 0), (_pos select 1), ((_pos select 2) + 1.5)], _sz, _sz, 0, _txt, 2, 0.04, "RobotoCondensed", "center"];
        };
    } forEach _list;
    true
