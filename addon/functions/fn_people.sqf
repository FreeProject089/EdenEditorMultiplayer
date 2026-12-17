    // Who each member is to the server: lobby.state `people` (0.7.0), which the server sends to the
    // host and the session's admins only. The Members list marks a newcomer and a name the server
    // could not confirm; the detail box under it says the other names used, first seen and visits.
    //   ["lobby", msg] call EEM_fnc_people        ->  members kept; 0 when the field is absent (cleared:
    //                                                 a demoted admin stops seeing it at once)
    //   ["mark", clientId] call EEM_fnc_people    ->  the short mark for the list row, "" when none
    //   ["detail", clientId] call EEM_fnc_people  ->  the detail box text, "" when none (the note line
    //                                                 only when a row carries one: the server keeps the
    //                                                 host's notes for the console pass)
    //   ["names"] call EEM_fnc_people             ->  every name the server listed (fn_diagState masks them)
    // Everything kept here is the server's text, so it is treated as data: control, bidi and
    // zero-width characters removed (fn_netText), cut to a length, shown only through lbAdd / ctrlSetText (plain text, no structured-text
    // markup, AGENTS.md 4.12) and only ever as a format ARGUMENT, never as the format (4.11).
    // Kept in uiNamespace with its session id: a preview replaces missionNamespace (4.26), and the
    // server does not resend lobby.state just because this game came back from one.
    params [["_mode", "", [""]], ["_arg", ""]];
    // [text, max] call _clean -> the text through the network-text cleaner (fn_netText: controls,
    // bidi and zero-width characters removed), at most max characters.
    private _clean = { _this call EEM_fnc_netText };
    private _store = uiNamespace getVariable ["EEM_people", []];
    if (!((_store isEqualType []) && {(count _store) == 2} && {(_store select 1) isEqualType createHashMap})) then { _store = ["", createHashMap]; };
    private _sid = call EEM_fnc_actSid;

    if (_mode == "lobby") exitWith {
        if (!(_arg isEqualType createHashMap)) exitWith { 0 };
        private _ls = _arg getOrDefault ["sessionId", ""];
        if ((!(_ls isEqualType "")) || {_ls == ""} || {!(_ls isEqualTo _sid)}) exitWith { 0 };
        // This member's role, from the same frame: a promotion to admin (or a demotion) shows in
        // the panel without waiting for the next join (EEM_myRole was set at join time only).
        private _me = missionNamespace getVariable ["EEM_clientId", ""];
        private _cl = _arg getOrDefault ["clients", []];
        if (_cl isEqualType []) then {
            {
                if ((_x isEqualType createHashMap) && {(_x getOrDefault ["clientId", ""]) isEqualTo _me} && {(_x getOrDefault ["role", ""]) in ["host", "admin", "editor", "viewer"]}) then {
                    if (!((_x getOrDefault ["role", ""]) isEqualTo (missionNamespace getVariable ["EEM_myRole", ""]))) then {
                        ["info", "session", "role changed", ["role", _x getOrDefault ["role", ""], "was", missionNamespace getVariable ["EEM_myRole", ""]]] call EEM_fnc_log;
                    };
                    missionNamespace setVariable ["EEM_myRole", _x getOrDefault ["role", ""]];
                };
            } forEach _cl;
        };
        private _pp = _arg getOrDefault ["people", 0];
        // Keyed by client id; a list of rows carrying `clientId` reads the same.
        if (_pp isEqualType []) then {
            private _byId = createHashMap;
            { if ((_x isEqualType createHashMap) && {(_x getOrDefault ["clientId", 0]) isEqualType ""}) then { _byId set [_x getOrDefault ["clientId", ""], _x]; }; } forEach _pp;
            _pp = _byId;
        };
        if (!(_pp isEqualType createHashMap)) exitWith {
            if ((count (_store select 1)) > 0) then { ["info", "people", "cleared", ["why", "lobby.state without people (not host or admin)"]] call EEM_fnc_log; };
            uiNamespace setVariable ["EEM_people", [_ls, createHashMap]];
            0
        };
        private _out = createHashMap;
        private _e = [];
        {
            // 256 members at most: the server's own ceiling per session.
            private _pid = _x;
            if (((count _out) < 256) && {_pid isEqualType ""} && {(count _pid) <= 64} && {_y isEqualType createHashMap}) then {
                private _st = _y getOrDefault ["status", ""];
                if (_st in ["new", "known", "verified", "unverified"]) then {
                    private _fs = _y getOrDefault ["firstSeen", 0];
                    if ((!(_fs isEqualType 0)) || {!(finite _fs)}) then { _fs = 0; };
                    private _vi = _y getOrDefault ["visits", 0];
                    if ((!(_vi isEqualType 0)) || {!(finite _vi)} || {_vi < 0}) then { _vi = 0; };
                    private _nm = _y getOrDefault ["names", []];
                    if (!(_nm isEqualType [])) then { _nm = []; };
                    _nm = ((_nm select { _x isEqualType "" }) apply { [_x, 48] call _clean }) select { _x != "" };
                    if ((count _nm) > 5) then { _nm resize 5; };
                    _e = [_st, _fs, floor (_vi min 1000000), _nm, [_y getOrDefault ["note", ""], 160] call _clean];
                    _out set [_pid, _e];
                };
            };
        } forEach _pp;
        uiNamespace setVariable ["EEM_people", [_ls, _out]];
        count _out
    };

    // The rest reads the record of one member of THIS session.
    private _rec = [];
    if (((_store select 0) isEqualTo _sid) && {_sid != ""} && {_arg isEqualType ""}) then { _rec = (_store select 1) getOrDefault [_arg, []]; };

    if (_mode == "names") exitWith {
        private _all = [];
        { { _all pushBackUnique _x; } forEach (_y select 3); } forEach (_store select 1);
        _all
    };

    if (_mode == "mark") exitWith {
        if ((count _rec) < 5) exitWith { "" };
        // Literal keys, so tools/i18n.test.mjs sees each one used (index = the status).
        [["dock.ppl.mark.new", "dock.ppl.mark.known", "dock.ppl.mark.verified", "dock.ppl.mark.unverified"] select (["new", "known", "verified", "unverified"] find (_rec select 0))] call EEM_fnc_tr
    };

    if (_mode == "detail") exitWith {
        if ((count _rec) < 5) exitWith { "" };
        private _lines = [[["dock.ppl.why.new", "dock.ppl.why.known", "dock.ppl.why.verified", "dock.ppl.why.unverified"] select (["new", "known", "verified", "unverified"] find (_rec select 0))] call EEM_fnc_tr];
        // The names other than the one in use now (the server lists the newest first).
        private _now = "";
        { if ((_x isEqualType createHashMap) && {(_x getOrDefault ["clientId", ""]) isEqualTo _arg}) then { _now = _x getOrDefault ["name", ""]; }; } forEach (missionNamespace getVariable ["EEM_presenceCache", []]);
        private _other = (_rec select 3) select { !(_x isEqualTo _now) };
        if ((count _other) > 3) then { _other resize 3; };
        private _seen = "";
        // firstSeen: the server's epoch milliseconds. A float32 keeps about two minutes of it
        // (fn_banUntil), plenty for a date. Days to a civil date: Howard Hinnant's days_from_civil, reversed.
        private _ms = _rec select 1;
        if (_ms >= 1000000000000) then {
            private _z = (floor (_ms / 86400000)) + 719468;
            private _era = floor (_z / 146097);
            private _doe = _z - (_era * 146097);
            private _yoe = floor ((_doe - (floor (_doe / 1460)) + (floor (_doe / 36524)) - (floor (_doe / 146096))) / 365);
            private _doy = _doe - ((365 * _yoe) + (floor (_yoe / 4)) - (floor (_yoe / 100)));
            private _mp = floor (((5 * _doy) + 2) / 153);
            private _d = _doy - (floor (((153 * _mp) + 2) / 5)) + 1;
            private _mo = _mp + ([-9, 3] select (_mp < 10));
            private _yr = _yoe + (_era * 400) + ([0, 1] select (_mo <= 2));
            _seen = format ["%1-%2-%3", _yr, ([str _mo, "0" + str _mo] select (_mo < 10)), ([str _d, "0" + str _d] select (_d < 10))];
        };
        private _l2 = [];
        if ((count _other) > 0) then { _l2 pushBack (["dock.ppl.aka", _other joinString ", "] call EEM_fnc_tr); };
        if (_seen != "") then { _l2 pushBack (["dock.ppl.seen", _seen, _rec select 2] call EEM_fnc_tr); };
        if ((count _l2) > 0) then { _lines pushBack (_l2 joinString " "); };
        if ((_rec select 4) != "") then { _lines pushBack (["dock.ppl.note", _rec select 4] call EEM_fnc_tr); };
        _lines joinString (toString [10])
    };
    ["warn", "people", "bad mode", ["mode", _mode]] call EEM_fnc_log;
    ""
