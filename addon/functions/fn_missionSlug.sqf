    // The session's mission folder name made from a title, when the host has no saved mission.
    //   [title] call EEM_fnc_missionSlug  ->  string (1-40 of [A-Za-z0-9_-])
    // Same algorithm as the server's mission_slug (server-rs/src/protocol.rs); shared vectors in
    // tests/fixtures/mission_slug.json, checked here by AT135. ASCII letters, digits, '_' and '-'
    // are kept, a space or '.' becomes '_', anything else is dropped; '_' runs collapse; '_' and
    // '-' are trimmed at both ends; at most 40 characters; never empty; never a reserved name.
    if ((count _this) < 1) exitWith { diag_log "[EEM] missionSlug: no title, fallback name"; "eem_mission" };
    private _t = _this select 0;
    if (!(_t isEqualType "")) then { _t = ""; };
    private _out = [];
    private _last = -1;
    {
        private _c = _x;
        private _keep = ((_c >= 48) && {_c <= 57}) || {(_c >= 65) && {_c <= 90}} || {(_c >= 97) && {_c <= 122}} || {_c == 45} || {_c == 95};
        if ((_c == 32) || {_c == 46}) then { _c = 95; _keep = true; };
        if (_keep && {!((_c == 95) && {_last == 95})}) then { _out pushBack _c; _last = _c; };
    } forEach (toArray _t);
    // Trim '_' (95) and '-' (45) at both ends, cut to 40, trim again.
    while { ((count _out) > 0) && {(_out select 0) in [45, 95]} } do { _out deleteAt 0; };
    if ((count _out) > 40) then { _out resize 40; };
    while { ((count _out) > 0) && {(_out select ((count _out) - 1)) in [45, 95]} } do { _out deleteAt ((count _out) - 1); };
    private _s = toString _out;
    if (_s == "") then { _s = "eem_mission"; };
    if ((toLower _s) in ["con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"]) then { _s = _s + "_mission"; };
    _s
