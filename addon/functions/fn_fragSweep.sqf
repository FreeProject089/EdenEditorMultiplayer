    // Drop reassembly buffers that never completed. A fragment set whose last
    // part was lost would otherwise sit in memory for the rest of the session.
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
