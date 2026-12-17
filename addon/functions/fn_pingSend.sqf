    // Send a ping.add for a world position.
    //   [pos] call EEM_fnc_pingSend  ->  bool
    // Rate-limited to 1 per second here too so a held key does not fill the outbox; the
    // server enforces the same limit and a cap of 5 active pings.
    params [["_pos", [], [[]]]];
    if ((count _pos) < 3) exitWith { false };
    private _now = diag_tickTime;
    if ((_now - (missionNamespace getVariable ["EEM_pingLastAt", -10])) < 1) exitWith {
        diag_log "[EEM] pingSend: local rate limit";
        false
    };
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith {
        [(["dock.ping.needSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        false
    };
    missionNamespace setVariable ["EEM_pingLastAt", _now];
    private _x0 = ((_pos select 0) max -99999) min 99999;
    private _y0 = ((_pos select 1) max -99999) min 99999;
    private _z0 = ((_pos select 2) max -99999) min 99999;
    private _ex = createHashMapFromArray [["pos", [_x0, _y0, _z0]], ["pingKind", "attention"]];
    ["ping.add", _ex] call EEM_fnc_actSend;
    diag_log text format ["[EEM] pingSend: %1", [_x0, _y0, _z0]];
    true
