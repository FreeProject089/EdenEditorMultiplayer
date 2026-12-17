    // Autotest cases AT135-AT136: "Copy on this PC" pure parts (no save, no dialog).
    // AT135 uses the vectors of tests/fixtures/mission_slug.json (tests/mission_file.test.ts checks
    // that every expected output below is the server's too).
    private _vec = [
        ["Operation Red Dawn", "Operation_Red_Dawn"],
        ["Case_Kept-01", "Case_Kept-01"],
        ["  a..b  ", "a_b"],
        ["-lead_and-trail-", "lead_and-trail"],
        ["a/b\c:d*e?", "abcde"],
        ["éàü", "eem_mission"],
        ["Opé ration", "Op_ration"],
        ["", "eem_mission"],
        ["con", "con_mission"],
        ["COM1", "COM1_mission"],
        ["xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx yz", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"],
        ["abcdefghijabcdefghijabcdefghijabcdefghijKLMN", "abcdefghijabcdefghijabcdefghijabcdefghij"]
    ];
    private _bad = [];
    private _g = "";
    {
        _g = [(_x select 0)] call EEM_fnc_missionSlug;
        if (!(_g isEqualTo (_x select 1))) then { _bad pushBack [(_x select 0), _g, (_x select 1)]; };
    } forEach _vec;
    ["AT135.missionSlug", (_bad isEqualTo []), format ["%1 vector(s), wrong: %2", count _vec, _bad]] call EEM_fnc_atCheck;

    // AT136 - the save decision. Base: in a session, settled, saved under the session's name,
    // last save 10 min ago, setting 5 min.
    private _base = createHashMapFromArray [["min", 5], ["reason", "interval"], ["now", 10000], ["savedAt", 9400], ["reqAt", 9400],
        ["joined", true], ["detached", false], ["worldOk", true], ["hold", false], ["busy", false], ["preview", false],
        ["dialog", false], ["target", "raid"], ["nameOk", true], ["owned", true], ["asks", 0], ["askAt", -100000]];
    private _case = {
        params ["_over"];
        private _f = createHashMap;
        _f merge _base;
        { _f set [(_x select 0), (_x select 1)]; } forEach _over;
        ([_f] call EEM_fnc_localCopyDecide)
    };
    private _got = [];
    private _want = [];
    _got pushBack ([[]] call _case);                                         _want pushBack ["save", "interval"];
    _got pushBack ([[["min", 0]]] call _case);                               _want pushBack ["skip", "off"];
    _got pushBack ([[["joined", false]]] call _case);                        _want pushBack ["skip", "no-session"];
    _got pushBack ([[["detached", true]]] call _case);                       _want pushBack ["skip", "detached"];
    _got pushBack ([[["worldOk", false]]] call _case);                       _want pushBack ["skip", "other-terrain"];
    _got pushBack ([[["preview", true]]] call _case);                        _want pushBack ["skip", "preview"];
    _got pushBack ([[["hold", true]]] call _case);                           _want pushBack ["wait", "held"];
    _got pushBack ([[["busy", true]]] call _case);                           _want pushBack ["wait", "busy"];
    _got pushBack ([[["savedAt", 9900]]] call _case);                        _want pushBack ["wait", "interval"];
    _got pushBack ([[["savedAt", 9900], ["reason", "version"]]] call _case); _want pushBack ["save", "version"];
    _got pushBack ([[["reqAt", 9970], ["reason", "leave"]]] call _case);     _want pushBack ["wait", "min-60s"];
    _got pushBack ([[["nameOk", false]]] call _case);                        _want pushBack ["skip", "needs-name"];
    _got pushBack ([[["nameOk", false], ["reason", "ask"]]] call _case);     _want pushBack ["ask", "asked"];
    _got pushBack ([[["nameOk", false], ["reason", "version"]]] call _case); _want pushBack ["skip", "needs-name"];
    _got pushBack ([[["nameOk", false], ["reason", "leave"]]] call _case);   _want pushBack ["skip", "needs-name"];
    _got pushBack ([[["owned", false]]] call _case);                         _want pushBack ["skip", "not-ours"];
    _got pushBack ([[["owned", false], ["reason", "version"]]] call _case);  _want pushBack ["skip", "not-ours"];
    _got pushBack ([[["reason", "ask"], ["reqAt", -100000]]] call _case);    _want pushBack ["save", "ask"];
    _got pushBack ([[["target", ""]]] call _case);                           _want pushBack ["skip", "no-name"];
    _got pushBack ([[["dialog", true]]] call _case);                         _want pushBack ["skip", "dialog-open"];
    ["AT136.localCopyDecide", (_got isEqualTo _want), format ["got=%1 want=%2", _got, _want]] call EEM_fnc_atCheck;
    diag_log "[EEM] atLocalCopy: AT135-AT136 done";
