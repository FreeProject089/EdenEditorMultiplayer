    // Autotest cases AT137-AT140: 0.6.0 host leaving, reference copy, missing mods (pure parts only:
    // nothing is saved, sent or opened).
    // AT137 - fn_hostGoneDecide. Base: a member of an embedded session, joined, not told yet.
    private _got = [];
    private _want = [];
    _got pushBack (["closed", true, false, true, 0, false, "host-left"] call EEM_fnc_hostGoneDecide);         _want pushBack [true, "closed"];
    _got pushBack (["closed", false, false, true, 0, false, "host closed the session"] call EEM_fnc_hostGoneDecide); _want pushBack [true, "closed"];
    _got pushBack (["closed", false, false, true, 0, false, "server-stopping"] call EEM_fnc_hostGoneDecide);   _want pushBack [false, "server-restart"];
    _got pushBack (["closed", true, false, true, 0, false, "server-stopping"] call EEM_fnc_hostGoneDecide);    _want pushBack [true, "closed"];
    _got pushBack (["closed", true, true, true, 0, false, "host-left"] call EEM_fnc_hostGoneDecide);          _want pushBack [false, "host"];
    _got pushBack (["closed", true, false, false, 0, false, "host-left"] call EEM_fnc_hostGoneDecide);        _want pushBack [false, "no-session"];
    _got pushBack (["closed", true, false, true, 0, true, "host-left"] call EEM_fnc_hostGoneDecide);          _want pushBack [false, "already-told"];
    _got pushBack (["socketLost", true, false, true, 5, false, ""] call EEM_fnc_hostGoneDecide);              _want pushBack [false, "wait"];
    _got pushBack (["socketLost", true, false, true, 20, false, ""] call EEM_fnc_hostGoneDecide);             _want pushBack [true, "lost-20s"];
    _got pushBack (["socketLost", false, false, true, 300, false, ""] call EEM_fnc_hostGoneDecide);           _want pushBack [false, "not-embedded"];
    _got pushBack (["socketLost", true, true, true, 300, false, ""] call EEM_fnc_hostGoneDecide);             _want pushBack [false, "host"];
    _got pushBack (["other", true, false, true, 300, false, ""] call EEM_fnc_hostGoneDecide);                 _want pushBack [false, "unknown-event"];
    _got pushBack (["closed", true] call EEM_fnc_hostGoneDecide);                                             _want pushBack [false, "bad-args"];
    ["AT137.hostGoneDecide", (_got isEqualTo _want), format ["got=%1 want=%2", _got, _want]] call EEM_fnc_atCheck;

    // AT138 - fn_refPublishDecide [complete, isHost, role, refAgeSec, lastPubAt, now].
    _got = [];
    _want = [];
    _got pushBack ([true, true, "host", 30, -100000, 1000] call EEM_fnc_refPublishDecide);     _want pushBack [true, "host"];
    _got pushBack ([false, true, "host", -1, -100000, 1000] call EEM_fnc_refPublishDecide);    _want pushBack [false, "incomplete"];
    _got pushBack ([true, true, "host", -1, 950, 1000] call EEM_fnc_refPublishDecide);         _want pushBack [false, "min-2min"];
    _got pushBack ([true, false, "editor", -1, -100000, 1000] call EEM_fnc_refPublishDecide);  _want pushBack [true, "no-reference"];
    _got pushBack ([true, false, "editor", 900, -100000, 1000] call EEM_fnc_refPublishDecide); _want pushBack [true, "reference-old"];
    _got pushBack ([true, false, "editor", 120, -100000, 1000] call EEM_fnc_refPublishDecide); _want pushBack [false, "reference-recent"];
    _got pushBack ([true, false, "viewer", -1, -100000, 1000] call EEM_fnc_refPublishDecide);  _want pushBack [false, "no-edit-right"];
    _got pushBack ([true, false, "admin", 600, 870, 1000] call EEM_fnc_refPublishDecide);      _want pushBack [true, "reference-old"];
    _got pushBack ([true, false] call EEM_fnc_refPublishDecide);                               _want pushBack [false, "bad-args"];
    ["AT138.refPublishDecide", (_got isEqualTo _want), format ["got=%1 want=%2", _got, _want]] call EEM_fnc_atCheck;

    // AT139 - fn_missingCount and the plural-aware "local copy incomplete" text.
    private _mk = {
        params ["_n", "_mods"];
        private _h = createHashMap;
        for "_i" from 1 to _n do { _h set [format ["u%1", _i], createHashMapFromArray [["mod", (_mods select ((_i - 1) mod (count _mods)))], ["class", "C"]]]; };
        _h
    };
    private _c0 = [createHashMap] call EEM_fnc_missingCount;
    private _c1 = [([1, ["RHSUSAF"]] call _mk)] call EEM_fnc_missingCount;
    private _c3 = [([3, ["RHSUSAF"]] call _mk)] call EEM_fnc_missingCount;
    private _c5 = [([5, ["A", "B", "C", "D", ""]] call _mk)] call EEM_fnc_missingCount;
    private _t1 = ["dock.lc.incomplete1", (_c1 select 1)] call EEM_fnc_tr;
    private _t3 = ["dock.lc.incompleteN", (_c3 select 0), (_c3 select 1)] call EEM_fnc_tr;
    private _ok139 = ((_c0 select 0) == 0) && {(_c1 isEqualTo [1, "RHSUSAF", ["RHSUSAF"]])} && {(_c3 isEqualTo [3, "RHSUSAF", ["RHSUSAF"]])}
        && {((_c5 select 0) == 5)} && {((_c5 select 1) isEqualTo "A, B, C, ...")} && {((_c5 select 2) isEqualTo ["A", "B", "C", "D", "?"])}
        && {((_t1 find "RHSUSAF") >= 0)} && {((_t3 find "3") >= 0)} && {((_t3 find "RHSUSAF") >= 0)} && {!(_t1 isEqualTo _t3)};
    ["AT139.missingCountText", _ok139, format ["c0=%1 c1=%2 c3=%3 c5=%4 t1=%5 t3=%6", _c0, _c1, _c3, _c5, _t1, _t3]] call EEM_fnc_atCheck;

    // AT140 - Workshop ids: the check, and which pages "Get the missing mods" would open.
    private _ids = [["843425103", true], ["1", true], ["00000000000000000001", true], ["0", false], ["000", false], ["", false],
        ["12a", false], ["-1", false], ["123 456", false], ["https://x/?id=1", false], ["123456789012345678901", false], [843425103, false]];
    private _bad = [];
    { if (!(([(_x select 0)] call EEM_fnc_workshopIdOk) isEqualTo (_x select 1))) then { _bad pushBack (_x select 0); }; } forEach _ids;
    private _req = [
        createHashMapFromArray [["mod", "rhsusaf"], ["workshopId", "843425103"]],
        createHashMapFromArray [["name", "@CUP_Units"], ["workshopId", "497661914"]],
        createHashMapFromArray [["mod", "local_mod"], ["workshopId", "0"]],
        createHashMapFromArray [["mod", "evil"], ["workshopId", "https://evil.example"]]
    ];
    private _plan = [["RHSUSAF", "cup_units", "local_mod", "evil", "unknown"], _req] call EEM_fnc_missingModsPlan;
    private _want140 = [[["RHSUSAF", "843425103"], ["cup_units", "497661914"]], ["local_mod", "evil", "unknown"]];
    private _many = [];
    for "_i" from 1 to 7 do { _many pushBack (createHashMapFromArray [["mod", format ["m%1", _i]], ["workshopId", str (1000 + _i)]]); };
    private _plan7 = [["m1", "m2", "m3", "m4", "m5", "m6", "m7"], _many] call EEM_fnc_missingModsPlan;
    private _ok140 = (_bad isEqualTo []) && {(_plan isEqualTo _want140)} && {((count (_plan7 select 0)) == 5)} && {((_plan7 select 1) isEqualTo ["m6", "m7"])};
    ["AT140.workshopIds", _ok140, format ["wrong ids=%1 plan=%2 plan7=%3", _bad, _plan, _plan7]] call EEM_fnc_atCheck;
    diag_log "[EEM] atHostGone: AT137-AT140 done";
