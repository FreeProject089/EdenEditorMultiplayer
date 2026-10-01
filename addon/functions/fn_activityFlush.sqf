    // Turn buffered activity into short Eden toasts (K4).
    //
    //   call EEM_fnc_activityFlush          from the pump, every frame; cheap
    //
    // One author is announced at most once per 2 s (the window starts at their
    // first buffered op), and each announcement is one line per action, e.g.
    // "Alice moved 3 object(s)". EEM_toasts = false silences the toasts; the
    // buffer is still drained so that switching them back on does not replay
    // minutes of history.
    private _buf = missionNamespace getVariable ["EEM_actBuf", createHashMap];
    if ((count _buf) == 0) exitWith { false };
    private _now = diag_tickTime;
    private _due = [];
    {
        if ((_now - (_y getOrDefault ["t", _now])) >= 2) then { _due pushBack _x; };
    } forEach _buf;
    if ((count _due) == 0) exitWith { false };
    private _show = missionNamespace getVariable ["EEM_toasts", true];
    if !(_show isEqualType true) then { _show = true; };
    private _names = missionNamespace getVariable ["EEM_peerNames", createHashMap];
    {
        private _cid = _x;
        private _rec = _buf get _cid;
        _buf deleteAt _cid;
        if (_show) then {
            private _who = _names getOrDefault [_cid, ""];
            if (_who == "") then { _who = [_cid] call EEM_fnc_shortId; };
            {
                private _cat = _x select 0;
                private _n = count (_rec getOrDefault [_cat, createHashMap]);
                if (_n > 0) then {
                    private _t = [(_x select 1), _who, _n] call EEM_fnc_tr;
                    diag_log text format ["[EEM] activity: %1", _t];
                    if (is3DEN) then { [_t, 0] call BIS_fnc_3DENNotification; };
                };
            } forEach [["created", "act.created"], ["moved", "act.moved"], ["edited", "act.edited"], ["deleted", "act.deleted"], ["other", "act.other"]];
        };
    } forEach _due;
    missionNamespace setVariable ["EEM_actBuf", _buf];
    true
