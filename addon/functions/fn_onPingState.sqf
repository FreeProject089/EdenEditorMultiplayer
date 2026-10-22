    // A ping.state frame in: someone (maybe me) placed a ping. Keep it for ~8 s.
    //
    //   [msg] call EEM_fnc_onPingState  ->  bool
    //
    // EEM_pings = [[id, clientId, name, rgba, pos, pingKind, tStart, tEnd], ...] in local
    // diag_tickTime. Bounded: 5 per member, 40 in all (oldest dropped). The server already scoped
    // the frame to my branch and rate-limited it; the checks here only keep a malformed frame
    // from throwing. A ping of someone else also gives a short toast and a soft UI sound.
    params [["_m", createHashMap, [createHashMap]]];
    private _cid = _m getOrDefault ["clientId", ""];
    private _pos = _m getOrDefault ["pos", []];
    if (!(_cid isEqualType "")) exitWith { false };
    if (_cid == "") exitWith { false };
    if (!(_pos isEqualType [])) exitWith { false };
    if ((count _pos) != 3) exitWith { false };
    if ((_pos findIf { !(_x isEqualType 0) }) >= 0) exitWith { false };
    private _nm = _m getOrDefault ["name", _cid];
    if (!(_nm isEqualType "")) then { _nm = _cid; };
    if ((count _nm) > 32) then { _nm = _nm select [0, 32]; };
    private _ttl = _m getOrDefault ["ttl", 8000];
    if (!(_ttl isEqualType 0)) then { _ttl = 8000; };
    _ttl = (_ttl max 1000) min 8000;
    private _pk = _m getOrDefault ["pingKind", "attention"];
    if (!(_pk isEqualType "")) then { _pk = "attention"; };
    private _col = [_m getOrDefault ["color", []]] call EEM_fnc_colorParse;
    private _now = diag_tickTime;
    private _list = missionNamespace getVariable ["EEM_pings", []];
    _list = _list select { (_x select 7) > _now };
    private _mine = _list select { (_x select 1) isEqualTo _cid };
    if ((count _mine) >= 5) then {
        private _oldest = _mine select 0;
        _list = _list - [_oldest];
    };
    if ((count _list) >= 40) then { _list deleteAt 0; };
    private _id = missionNamespace getVariable ["EEM_pingSeq", 0];
    _id = _id + 1;
    missionNamespace setVariable ["EEM_pingSeq", _id];
    _list pushBack [_id, _cid, _nm, _col, _pos, _pk, _now, _now + (_ttl / 1000)];
    missionNamespace setVariable ["EEM_pings", _list];
    diag_log text format ["[EEM] onPingState: %1 pinged at %2 (active %3)", _nm, _pos, count _list];
    if (!(_cid isEqualTo (missionNamespace getVariable ["EEM_clientId", ""]))) then {
        private _t = "";
        _t = ["act.pinged", _nm] call EEM_fnc_tr;
        if (is3DEN) then { [_t, 0] call BIS_fnc_3DENNotification; };
        if (missionNamespace getVariable ["EEM_pingSound", true]) then {
            playSoundUI ["addItemOk", 0.5];
        };
    };
    true
