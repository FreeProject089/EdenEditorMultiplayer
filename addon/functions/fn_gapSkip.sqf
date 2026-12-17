    // Last resort for a revision gap that replays never fill (an op the server holds but this
    // client cannot decode, or a frame lost for good): the session must not freeze on it.
    //   [] call EEM_fnc_gapSkip  ->  true when the line moved past the gap
    // Called by fn_requestSync once EEM_GAP_TRIES replays came back without filling the gap. The lowest
    // parked op says where its line starts (prev, or revision - 1 for an older server): the
    // watermark moves there, the op is applied through the normal path, which drains the rest.
    // What was skipped is logged and said to the person; Heal (verify) compares with the server.
    private _pending = missionNamespace getVariable ["EEM_pendingOps", createHashMap];
    if (!(_pending isEqualType createHashMap)) then { _pending = createHashMap; };
    private _last = missionNamespace getVariable ["EEM_lastApplied", 0];
    if ((count _pending) == 0) exitWith {
        diag_log text format ["[EEM] gapSkip: nothing parked at %1, nothing skipped (the replay itself is lost: still waiting)", _last];
        false
    };
    private _order = [];
    { _order pushBack [(_y getOrDefault ["revision", 0]), _x]; } forEach _pending;
    _order sort true;
    private _key = (_order select 0) select 1;
    private _op = _pending get _key;
    private _rev = _op getOrDefault ["revision", 0];
    private _prev = _op getOrDefault ["prev", -1];
    if (!(_prev isEqualType 0)) then { _prev = -1; };
    private _to = _rev - 1;
    if (_prev >= 0) then { _to = _prev; };
    if (_to <= _last) exitWith {
        diag_log text format ["[EEM] gapSkip: lowest parked op rev=%1 prev=%2 is not past %3, nothing skipped", _rev, _prev, _last];
        false
    };
    _pending deleteAt _key;
    missionNamespace setVariable ["EEM_pendingOps", _pending];
    missionNamespace setVariable ["EEM_lastApplied", _to];
    missionNamespace setVariable ["EEM_gapSkips", (missionNamespace getVariable ["EEM_gapSkips", 0]) + 1];
    ["net", "gapSkip", _to - _last] call EEM_fnc_diagCount;
    missionNamespace setVariable ["EEM_gapTries", 0];
    diag_log text format ["[EEM] gapSkip: revisions %1 to %2 never arrived readable, skipped; applying rev %3 and what follows", _last + 1, _to, _rev];
    if (hasInterface) then { [(["net.gapSkip", _to - _last] call EEM_fnc_tr), 2] call EEM_fnc_menuSay; };
    [_op] call EEM_fnc_applyRemoteOp;
    true
