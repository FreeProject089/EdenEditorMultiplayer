    // Drop reassembly buffers not completed within 30 s (a lost part would otherwise
    // keep them for the whole session).
    //   call EEM_fnc_fragSweep  ->  true
    private _frags = missionNamespace getVariable ["EEM_frags", createHashMap];
    missionNamespace setVariable ["EEM_frags", _frags];
    if ((count _frags) == 0) exitWith { true };
    private _dead = [];
    {
        private _age = diag_tickTime - ((_y) select 0);
        if (_age > 30) then { _dead pushBack _x; };
    } forEach _frags;
    {
        diag_log text format ["[EEM] frag: timed out incomplete message %1", _x];
        _frags deleteAt _x;
    } forEach _dead;
    true
