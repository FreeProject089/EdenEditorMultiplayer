    // Whether this client sends its mission into a session that has none (the seed).
    //   [emptySession, role] call EEM_fnc_seedAllowed  ->  bool
    // Only the host or an admin seeds: two members arriving together in an empty session
    // must not both upload. Pure: AT130 checks it.
    if ((count _this) < 2) exitWith { diag_log "[EEM] seedAllowed: called without [empty, role], no seed"; false };
    private _empty = (_this select 0) isEqualTo true;
    private _role = _this select 1;
    if (!(_role isEqualType "")) exitWith { diag_log text format ["[EEM] seedAllowed: role %1 is not a string, no seed", _role]; false };
    _empty && {((toLower _role) in ["host", "admin"])}
