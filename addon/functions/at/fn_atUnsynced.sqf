    // Autotest cases AT260-AT269: the unsynced detector (docs/dev/sync.md, "Changes that are not shared").
    // Called unscheduled from fn_atCoverage (isNil): the pump cannot capture between a change and
    // its check. Every entity made here is deleted at the end, nothing is sent, and every variable
    // touched (record, code gate, attribute spec cache, shadow) is put back.
    private _svRec = +(uiNamespace getVariable ["EEM_unsynced", createHashMap]);
    private _svInit = missionNamespace getVariable ["EEM_allowInit", false];
    private _svCap = missionNamespace getVariable ["EEM_unsyncedCap", 100];
    private _svUser = uiNamespace getVariable ["EEM_userEditAt", -1];
    private _svNew = uiNamespace getVariable ["EEM_unsyncedNewAt", -1];
    private _svOn = missionNamespace getVariable ["EEM_unsyncedOn", true];
    private _cls = "Land_Can_V3_F";
    private _ck = "Object|" + _cls;
    private _specCache = missionNamespace getVariable ["EEM_attrSpecCache", createHashMap];
    missionNamespace setVariable ["EEM_attrSpecCache", _specCache];
    private _svSpec = _specCache getOrDefault [_ck, nil];
    private _dropMap = missionNamespace getVariable ["EEM_attrSpecDropped", createHashMap];
    missionNamespace setVariable ["EEM_attrSpecDropped", _dropMap];
    private _svDrop = _dropMap getOrDefault [_ck, nil];
    private _shadow = missionNamespace getVariable ["EEM_unsyncedShadow", createHashMap];
    missionNamespace setVariable ["EEM_unsyncedShadow", _shadow];
    private _self = missionNamespace getVariable ["EEM_unsyncedSelf", createHashMap];
    missionNamespace setVariable ["EEM_unsyncedSelf", _self];
    private _svSelfName = "Object|name" in _self;
    uiNamespace setVariable ["EEM_unsynced", createHashMap];
    missionNamespace setVariable ["EEM_unsyncedOn", true];
    private _rec = createHashMap;
    private _row = createHashMap;
    private _made = [];

    // AT260 - every reason of the fixed list has its why / what-to-do text in English and French.
    private _bad = [];
    {
        private _ks = [(_y select 0), (_y select 1)];
        {
            private _k = _x;
            if ((([_k, "", "", "", "", "", "", "", "", "", "en"] call EEM_fnc_tr) == _k) || {(([_k, "", "", "", "", "", "", "", "", "", "fr"] call EEM_fnc_tr) == _k)}) then { _bad pushBack _k; };
        } forEach _ks;
    } forEach (call EEM_fnc_unsyncedReasons);
    ["AT260.reasonsTranslated", (count _bad) == 0, format ["untranslated=%1 reasons=%2", _bad, count (call EEM_fnc_unsyncedReasons)]] call EEM_fnc_atCheck;

    private _p = [260] call EEM_fnc_atPos;
    private _ent = create3DENEntity ["Object", _cls, _p];
    if (isNil "_ent") then { _ent = objNull; };
    if (!([_ent] call EEM_fnc_entAlive)) then {
        {
            [_x, false, "create3DENEntity returned nothing", "this build did not create the test object"] call EEM_fnc_atCheck;
        } forEach ["AT261.codeOffRecorded", "AT262.codeOnClears", "AT263.outsideSetRecorded", "AT264.revertClears", "AT265.selfChangeNeverReported"];
    } else {
        _made pushBack _ent;
        // A test-only spec: "name" as a code attribute of this class (the real spec has no
        // writable code attribute on a prop, and "name" is writable on any object).
        _specCache set [_ck, [["name", true, ""]]];
        _dropMap deleteAt _ck;
        missionNamespace setVariable ["EEM_allowInit", false];
        _ent set3DENAttribute ["name", "eem_at261a"];
        private _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at261", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, nil, false, _ent] call EEM_fnc_unsyncedSeen;
        _ent set3DENAttribute ["name", "eem_at261b"];
        uiNamespace setVariable ["EEM_userEditAt", diag_tickTime];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at261", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, createHashMap, false, _ent] call EEM_fnc_unsyncedSeen;
        _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
        _row = _rec getOrDefault ["at261|name", createHashMap];
        ["AT261.codeOffRecorded", ((_row getOrDefault ["reason", ""]) == "code_off") && {!("name" in _cur)}, format ["row=%1 sent=%2", _row, keys _cur]] call EEM_fnc_atCheck;
        // AT262 - code sync on: the read sends it (genCapture emits the op for a key its base
        // lacks) and the row is answered.
        missionNamespace setVariable ["EEM_allowInit", true];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at261", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, createHashMap, false, _ent] call EEM_fnc_unsyncedSeen;
        _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
        ["AT262.codeOnClears", ("name" in _cur) && {!("at261|name" in _rec)}, format ["sent=%1 rows=%2", keys _cur, keys _rec]] call EEM_fnc_atCheck;
        missionNamespace setVariable ["EEM_allowInit", false];
        _shadow deleteAt "at261";

        // AT263 - an attribute outside the set EEM reads (past the per-class cap): changed -> recorded.
        _specCache set [_ck, []];
        _dropMap set [_ck, ["name"]];
        _ent set3DENAttribute ["name", "eem_at263a"];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at263", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, nil, false, _ent] call EEM_fnc_unsyncedSeen;
        _ent set3DENAttribute ["name", "eem_at263b"];
        uiNamespace setVariable ["EEM_userEditAt", diag_tickTime];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at263", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, createHashMap, false, _ent] call EEM_fnc_unsyncedSeen;
        _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
        _row = _rec getOrDefault ["at263|name", createHashMap];
        ["AT263.outsideSetRecorded", (_row getOrDefault ["reason", ""]) == "spec_cap", format ["row=%1", _row]] call EEM_fnc_atCheck;
        // AT264b - the shadow is lost (preview, rebaseline): re-adopting keeps the open row's
        // reference, so the next read neither clears the row nor counts the value as synced.
        _shadow deleteAt "at263";
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at263", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, nil, false, _ent] call EEM_fnc_unsyncedSeen;
        uiNamespace setVariable ["EEM_userEditAt", diag_tickTime];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at263", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, createHashMap, false, _ent] call EEM_fnc_unsyncedSeen;
        _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
        ["AT264b.rowSurvivesLostShadow", "at263|name" in _rec, format ["rows=%1", keys _rec]] call EEM_fnc_atCheck;
        // AT264 - put back to the value the others hold: the row goes.
        _ent set3DENAttribute ["name", "eem_at263a"];
        uiNamespace setVariable ["EEM_userEditAt", diag_tickTime];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at263", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, createHashMap, false, _ent] call EEM_fnc_unsyncedSeen;
        _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
        ["AT264.revertClears", !("at263|name" in _rec), format ["rows=%1", keys _rec]] call EEM_fnc_atCheck;

        // AT265 - a value that changes with no user edit since the last read: the first time it is
        // only held (a user edit can miss its stamp), the second time it is demoted for the session,
        // and a later change, even with a user edit, is never reported. The stamp is reset after
        // each write: set3DENAttribute may fire the history handler, which stamps.
        _self deleteAt "Object|name";
        (missionNamespace getVariable ["EEM_unsyncedChurn", createHashMap]) deleteAt "Object|name";
        _ent set3DENAttribute ["name", "eem_at265a"];
        uiNamespace setVariable ["EEM_userEditAt", -1];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at263", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, createHashMap, false, _ent] call EEM_fnc_unsyncedSeen;
        private _heldOnce = !("Object|name" in _self);
        _ent set3DENAttribute ["name", "eem_at265c"];
        uiNamespace setVariable ["EEM_userEditAt", -1];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at263", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, createHashMap, false, _ent] call EEM_fnc_unsyncedSeen;
        private _demoted = "Object|name" in _self;
        private _rowA = "at263|name" in (uiNamespace getVariable ["EEM_unsynced", createHashMap]);
        _ent set3DENAttribute ["name", "eem_at265b"];
        uiNamespace setVariable ["EEM_userEditAt", diag_tickTime];
        _cur = [_ent, "Object", _cls] call EEM_fnc_genRead;
        ["at263", "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _cur, createHashMap, false, _ent] call EEM_fnc_unsyncedSeen;
        private _rowB = "at263|name" in (uiNamespace getVariable ["EEM_unsynced", createHashMap]);
        ["AT265.selfChangeNeverReported", _heldOnce && {_demoted} && {!_rowA} && {!_rowB}, format ["heldOnce=%1 demoted=%2 rowAfterSelf=%3 rowAfterUserEdit=%4", _heldOnce, _demoted, _rowA, _rowB]] call EEM_fnc_atCheck;
        _shadow deleteAt "at263";
        if (!_svSelfName) then { _self deleteAt "Object|name"; };
    };

    // AT266 - the record is capped (oldest dropped) and deduplicated per entity + property.
    uiNamespace setVariable ["EEM_unsynced", createHashMap];
    missionNamespace setVariable ["EEM_unsyncedCap", 10];
    for "_i" from 1 to 15 do { ["at266", format ["p%1", _i], "rule", "x", "", "Object", "", ""] call EEM_fnc_unsyncedNote; };
    private _n1 = count (uiNamespace getVariable ["EEM_unsynced", createHashMap]);
    ["at266", "p15", "rule", "y", "", "Object", "", ""] call EEM_fnc_unsyncedNote;
    _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
    _row = _rec getOrDefault ["at266|p15", createHashMap];
    ["AT266.capAndDedupe", (_n1 == 10) && {(count _rec) == 10} && {(_row getOrDefault ["n", 0]) == 2} && {(uiNamespace getVariable ["EEM_unsyncedCount", -1]) == 10}, format ["afterCap=%1 afterRepeat=%2 n=%3 badge=%4", _n1, count _rec, _row getOrDefault ["n", 0], uiNamespace getVariable ["EEM_unsyncedCount", -1]]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_unsyncedCap", _svCap];
    [] call EEM_fnc_unsyncedClear;

    // AT267 - init edited with code sync off: no op, a code_off row; with code sync on the next
    // edit is sent and the row answered.
    missionNamespace setVariable ["EEM_allowInit", false];
    private _d0 = [[0, 0, 0], [0, 0, 0], _cls, "", "", "a=1;", []];
    private _d1 = [[0, 0, 0], [0, 0, 0], _cls, "", "", "a=2;", []];
    private _d2 = [[0, 0, 0], [0, 0, 0], _cls, "", "", "a=3;", []];
    private _ops = ["t", ["at267", "h0", _d0, objNull, 0], ["at267", "h1", _d1, objNull, 0]] call EEM_fnc_makeUpdateOps;
    private _hasInit = { ({ ((_x getOrDefault ["payload", createHashMap]) getOrDefault ["key", ""]) == "init" } count _this) > 0 };
    private _initOff = _ops call _hasInit;
    private _rowOff = ((uiNamespace getVariable ["EEM_unsynced", createHashMap]) getOrDefault ["at267|init", createHashMap]) getOrDefault ["reason", ""];
    missionNamespace setVariable ["EEM_allowInit", true];
    _ops = ["t", ["at267", "h1", _d1, objNull, 0], ["at267", "h2", _d2, objNull, 0]] call EEM_fnc_makeUpdateOps;
    private _initOn = _ops call _hasInit;
    private _rowOn = "at267|init" in (uiNamespace getVariable ["EEM_unsynced", createHashMap]);
    ["AT267.initCodeGate", (!_initOff) && {_rowOff == "code_off"} && {_initOn} && {!_rowOn}, format ["opWhenOff=%1 row=%2 opWhenOn=%3 rowAfter=%4", _initOff, _rowOff, _initOn, _rowOn]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_allowInit", false];

    // AT268 - receiver side: an attribute this game does not define is recorded (mod not installed
    // here), and an op the server refuses for a lock names the attribute of the own op.
    if ([_ent] call EEM_fnc_entAlive) then {
        private _w = ["at268", _ent, "Object", "EEM_atNoSuchProp", 1] call EEM_fnc_genWrite;
        private _held = missionNamespace getVariable ["EEM_genHeld", createHashMap];
        _held deleteAt "at268";
        private _sk = missionNamespace getVariable ["EEM_genSkipped", createHashMap];
        _sk deleteAt "EEM_atNoSuchProp";
        // One row per kind + property, not per entity: a second entity adds no row.
        ["at268x", _ent, "Object", "EEM_atNoSuchProp", 2] call EEM_fnc_genWrite;
        _held deleteAt "at268x";
        _sk deleteAt "EEM_atNoSuchProp";
        _row = (uiNamespace getVariable ["EEM_unsynced", createHashMap]) getOrDefault ["session:Object|EEM_atNoSuchProp", createHashMap];
        ["AT268a.remoteModMissing", (!_w) && {(_row getOrDefault ["reason", ""]) == "remote_mod_missing"} && {(_row getOrDefault ["n", 0]) == 2}, format ["written=%1 row=%2", _w, _row]] call EEM_fnc_atCheck;
    } else {
        ["AT268a.remoteModMissing", false, "no test object", "this build did not create the test object"] call EEM_fnc_atCheck;
    };
    private _my = missionNamespace getVariable ["EEM_myOps", []];
    private _fake = createHashMapFromArray [["operationId", "at268op"], ["type", "entity.attribute"], ["entityId", "at268b"], ["payload", createHashMapFromArray [["key", "a.someKey"], ["value", 1]]]];
    _my pushBack _fake;
    missionNamespace setVariable ["EEM_myOps", _my];
    ["rejected", createHashMapFromArray [["kind", "op.rejected"], ["code", "entity-locked"], ["operationId", "at268op"], ["entityId", "at268b"]]] call EEM_fnc_unsyncedRemote;
    private _fi = _my find _fake;
    if (_fi >= 0) then { _my deleteAt _fi; };
    _row = (uiNamespace getVariable ["EEM_unsynced", createHashMap]) getOrDefault ["at268b|a.someKey", createHashMap];
    ["AT268b.serverRejectNamed", (_row getOrDefault ["reason", ""]) == "locked", format ["row=%1", _row]] call EEM_fnc_atCheck;
    private _rows = [] call EEM_fnc_unsyncedList;
    private _sum = ["summary"] call EEM_fnc_unsyncedList;
    ["AT268c.listAndSummary", ((count (_rows select { (_x getOrDefault ["side", ""]) != "info" })) == 2) && {(_sum find "2 ") == 0} && {(_sum find "eem_at") < 0}, format ["rows=%1 summary=%2", count _rows, _sum]] call EEM_fnc_atCheck;
    [] call EEM_fnc_unsyncedClear;
    // AT268d - focus: a mission row has no entity; an entity row selects it (uuid mapped for the case only).
    private _fMis = ["mission|Intel.x"] call EEM_fnc_unsyncedFocus;
    if ([_ent] call EEM_fnc_entAlive) then {
        private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
        missionNamespace setVariable ["EEM_uuidToEden", _u2e];
        _u2e set ["at268focus", get3DENEntityID _ent];
        private _fEnt = ["at268focus|name"] call EEM_fnc_unsyncedFocus;
        _u2e deleteAt "at268focus";
        private _selNow = get3DENSelected "Object";
        ["AT268d.focus", (!_fMis) && {_fEnt} && {_ent in _selNow}, format ["missionRow=%1 entityRow=%2 selected=%3", _fMis, _fEnt, _ent in _selNow]] call EEM_fnc_atCheck;
        set3DENSelected [];
    } else {
        ["AT268d.focus", false, "no test object", "this build did not create the test object"] call EEM_fnc_atCheck;
    };

    // AT269 - cost, measured: genRead per entity with the detector off and on (with its compare),
    // for EEM_atUnsyncedSizes entities (500 and 2000 by default) of a vanilla prop with its real
    // attribute spec; then fn_unsyncedTick and fn_unsyncedList with a full record. These are reads
    // of the budgeted paths (adoption, rotating slice, sweeps: EEM_genBudgetSec), where the numbers
    // say how many entities fit in the budget. The selected entities are read outside the budget
    // on every pass; AT269b measures that path, which skips the detector.
    if (isNil "_svSpec") then { _specCache deleteAt _ck; } else { _specCache set [_ck, _svSpec]; };
    if (isNil "_svDrop") then { _dropMap deleteAt _ck; } else { _dropMap set [_ck, _svDrop]; };
    private _lines = [];
    private _worst = 0;
    {
        private _n = _x;
        private _batch = [];
        private _t0 = diag_tickTime;
        for "_i" from 0 to (_n - 1) do {
            private _e = create3DENEntity ["Object", _cls, [(_p select 0) + ((_i mod 50) * 3), (_p select 1) + (floor (_i / 50)) * 3, 0]];
            if (!isNil "_e") then { _batch pushBack _e; };
        };
        private _tMake = diag_tickTime - _t0;
        missionNamespace setVariable ["EEM_unsyncedOn", false];
        _t0 = diag_tickTime;
        { [_x, "Object", _cls] call EEM_fnc_genRead; } forEach _batch;
        private _tOff = diag_tickTime - _t0;
        missionNamespace setVariable ["EEM_unsyncedOn", true];
        _t0 = diag_tickTime;
        {
            private _c = [_x, "Object", _cls] call EEM_fnc_genRead;
            [format ["at269_%1", _forEachIndex], "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _c, nil, false, _x] call EEM_fnc_unsyncedSeen;
        } forEach _batch;
        private _tAdopt = diag_tickTime - _t0;
        _t0 = diag_tickTime;
        {
            private _c = [_x, "Object", _cls] call EEM_fnc_genRead;
            [format ["at269_%1", _forEachIndex], "Object", _cls, (missionNamespace getVariable ["EEM_genDrops", createHashMap]), _c, createHashMap, false, _x] call EEM_fnc_unsyncedSeen;
        } forEach _batch;
        private _tOn = diag_tickTime - _t0;
        { _shadow deleteAt (format ["at269_%1", _forEachIndex]); } forEach _batch;
        delete3DENEntities _batch;
        private _cnt = (count _batch) max 1;
        private _per = ((_tOn - _tOff) / _cnt) * 1000;
        _worst = _worst max _per;
        _lines pushBack format ["n=%1 made=%2 create=%3ms readOff=%4ms readOn=%5ms adopt=%6ms perEntityOverhead=%7ms", _n, count _batch, round (_tMake * 1000), round (_tOff * 1000), round (_tOn * 1000), round (_tAdopt * 1000), _per];
    } forEach (missionNamespace getVariable ["EEM_atUnsyncedSizes", [500, 2000]]);
    for "_i" from 1 to 100 do { [format ["at269r%1", _i], "p", "rule", "x", "", "Object", _cls, ""] call EEM_fnc_unsyncedNote; };
    private _t1 = diag_tickTime;
    missionNamespace setVariable ["EEM_unsyncedTickAt", -10];
    missionNamespace setVariable ["EEM_unsyncedPruneAt", -10];
    uiNamespace setVariable ["EEM_unsyncedSaidAt", diag_tickTime];
    call EEM_fnc_unsyncedTick;
    private _tTick = diag_tickTime - _t1;
    _t1 = diag_tickTime;
    [] call EEM_fnc_unsyncedList;
    private _tList = diag_tickTime - _t1;
    _lines pushBack format ["tick(100 rows, prune)=%1ms list(100 rows)=%2ms", _tTick * 1000, _tList * 1000];
    diag_log text format ["[EEM-AT] AT269 cost: %1", _lines joinString " | "];
    [] call EEM_fnc_unsyncedClear;
    // A measurement, not a verdict (AGENTS.md 4.17): it passes when it ran. The prop holds almost
    // nothing back; units and modded classes with code attributes are not measured here.
    ["AT269.cost", (count _lines) > 1, format ["worstOverheadPerEntity=%1ms %2", _worst, _lines joinString " | "]] call EEM_fnc_atCheck;

    // AT269b - the selection path of fn_genCapture: selected entities are read on every pass,
    // outside the budget, so that read skips the detector (no shadow entry, no extra reads of code
    // attributes); a sweep (after a history event) reads them again with it, inside the budget.
    // Measured on EEM_atUnsyncedSelN (100) selected props, with copies of the identity maps and of
    // genBase so nothing of the session changes.
    private _nSel = missionNamespace getVariable ["EEM_atUnsyncedSelN", 100];
    private _selB = [];
    private _selU = [];
    private _pSel = [(_p select 0), (_p select 1) - 80, 0];
    for "_i" from 0 to (_nSel - 1) do {
        private _e = create3DENEntity ["Object", _cls, [(_pSel select 0) + ((_i mod 20) * 3), (_pSel select 1) + (floor (_i / 20)) * 3, 0]];
        if (!isNil "_e") then { if (!isNull _e) then { _selB pushBack _e; _made pushBack _e; }; };
    };
    private _svU2E = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _svE2U = missionNamespace getVariable ["EEM_edenToUuid", createHashMap];
    private _svBase = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _svGb = missionNamespace getVariable ["EEM_genBase", createHashMap];
    private _svKnobs = ["EEM_genSlice", "EEM_genBudgetSec", "EEM_genSweepLeft", "EEM_genSweepSlice", "EEM_genCursor", "EEM_genAdoptTries", "EEM_captureTimer"] apply { [_x, missionNamespace getVariable _x] };
    missionNamespace setVariable ["EEM_uuidToEden", +_svU2E];
    missionNamespace setVariable ["EEM_edenToUuid", +_svE2U];
    private _gbT = +_svGb;
    missionNamespace setVariable ["EEM_genBase", _gbT];
    {
        private _uS = call EEM_fnc_newUuid;
        [_uS, get3DENEntityID _x] call EEM_fnc_registerEntity;
        _selU pushBack _uS;
        _gbT set [_uS, ([_x, "Object", _cls, false] call EEM_fnc_genRead)];
    } forEach _selB;
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    // Every other entity counts as read already, so the passes read only the selection.
    { if (!((_y select 0) in _gbT)) then { _gbT set [(_y select 0), createHashMap]; }; } forEach (missionNamespace getVariable ["EEM_baseline", createHashMap]);
    missionNamespace setVariable ["EEM_genSlice", 0];
    missionNamespace setVariable ["EEM_genSweepSlice", 0];
    missionNamespace setVariable ["EEM_genSweepLeft", 0];
    missionNamespace setVariable ["EEM_genBudgetSec", -1];
    set3DENSelected _selB;
    private _seenSh = { ({ _x in (missionNamespace getVariable ["EEM_unsyncedShadow", createHashMap]) } count _selU) };
    private _tS = diag_tickTime;
    call EEM_fnc_genCapture;
    private _tSelOn = diag_tickTime - _tS;
    private _shSel = call _seenSh;
    missionNamespace setVariable ["EEM_unsyncedOn", false];
    _tS = diag_tickTime;
    call EEM_fnc_genCapture;
    private _tSelOff = diag_tickTime - _tS;
    missionNamespace setVariable ["EEM_unsyncedOn", true];
    missionNamespace setVariable ["EEM_genSweepLeft", _nSel];
    missionNamespace setVariable ["EEM_genBudgetSec", 30];
    _tS = diag_tickTime;
    call EEM_fnc_genCapture;
    private _tSweep = diag_tickTime - _tS;
    private _shSweep = call _seenSh;
    set3DENSelected [];
    { _shadow deleteAt _x; } forEach _selU;
    missionNamespace setVariable ["EEM_uuidToEden", _svU2E];
    missionNamespace setVariable ["EEM_edenToUuid", _svE2U];
    missionNamespace setVariable ["EEM_genBase", _svGb];
    missionNamespace setVariable ["EEM_baseline", _svBase];
    { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _svKnobs;
    private _perSel = ((_tSelOn / ((count _selB) max 1)) * 1000);
    private _l269b = format ["n=%1 selectionPass detectorOn=%2ms (%3ms an entity) detectorOff=%4ms detectorSawAfterSelection=%5 | sweepPass=%6ms detectorSawAfterSweep=%7", count _selB, round (_tSelOn * 1000), _perSel, round (_tSelOff * 1000), _shSel, round (_tSweep * 1000), _shSweep];
    diag_log text format ["[EEM-AT] AT269b selection: %1", _l269b];
    ["AT269b.selectionSkipsDetector", ((count _selB) > 0) && {(_shSel == 0)} && {(_shSweep == (count _selB))}, _l269b] call EEM_fnc_atCheck;

    // AT269c - fn_genRead inlines fn_attrOr, fn_getAttr, fn_compatRule and part of fn_genValid. The
    // loop below is the one it replaced, kept word for word as the reference: both must return the
    // same values and hold back the same ones (EEM_genDrops) for one entity of every kind, with the
    // code gate off and on and the detector off and on, and again with a sheet rule and a neverSend
    // entry put on two of the entity's own attributes. Then the cost: per entity, the fast read, the
    // reference and bare get3DENAttribute over the same list (the floor no inlining can go under),
    // with the attribute count, how many read empty, and the uptime (AGENTS.md 4.33).
    private _ref269 = {
        params ["_ent", "_kind", ["_class", ""], ["_detect", true]];
        private _out = createHashMap;
        if ((_kind == "Group") && {!(missionNamespace getVariable ["EEM_genGroups", true])}) exitWith { [_out, createHashMap] };
        if (!([_ent] call EEM_fnc_entAlive)) exitWith { [_out, createHashMap] };
        private _allow = missionNamespace getVariable ["EEM_allowInit", false];
        if (isNil {missionNamespace getVariable "EEM_compatRuleMap"}) then { [] call EEM_fnc_compatScan; };
        private _sheetKeys = (count (missionNamespace getVariable ["EEM_compatRuleMap", createHashMap])) + (count (missionNamespace getVariable ["EEM_compatNeverMap", createHashMap]));
        private _udet = (_detect isEqualTo true) && {((missionNamespace getVariable ["EEM_unsyncedOn", true]) isEqualTo true)};
        private _drops = createHashMap;
        {
            private _prop = _x select 0;
            private _isCode = _x select 1;
            private _typed = _x param [2, ""];
            if ((!_isCode) || {_allow}) then {
                private _v = [_ent, _prop, []] call EEM_fnc_attrOr;
                if ((_typed != "") && {_v isEqualType ""} && {!_allow}) then { if (_udet) then { _drops set [_prop, [_v, "code_off", ""]]; }; _v = []; };
                if ((!_allow) && {_v isEqualType ""} && {((toLower _v) find "<execute") >= 0}) then { if (_udet) then { _drops set [_prop, [_v, "code_off", ""]]; }; _v = []; };
                if ((_sheetKeys > 0) && {!(_v isEqualTo [])}) then {
                    private _why = [_kind, _prop, _v] call EEM_fnc_compatRule;
                    if (_why != "") then { if (_udet) then { _drops set [_prop, [_v, "sheet", _why]]; }; _v = []; };
                };
                if (!(_v isEqualTo [])) then {
                    private _gv = (_v isEqualType true) || {(_v isEqualType 0) && {(finite _v)} && {((abs _v) < 1000000000000)}};
                    if (!_gv) then { _gv = [_v] call EEM_fnc_genValid; };
                    if (_gv) then { _out set [_prop, _v]; } else { if (_udet) then { _drops set [_prop, [_v, "too_large", ""]]; }; };
                };
            } else {
                if (_udet) then {
                    private _cv = [_ent, _prop, []] call EEM_fnc_attrOr;
                    if (!(_cv isEqualTo [])) then { _drops set [_prop, [_cv, "code_off", ""]]; };
                };
            };
        } forEach ([_kind, _class] call EEM_fnc_attrSpec);
        if (_kind != "Group") then {
            private _lp = [_ent] call EEM_fnc_layerPath;
            if (_lp != "") then { _out set ["_layer", _lp]; };
        };
        [_out, _drops]
    };
    private _same269 = {
        params ["_a", "_b"];
        private _ok = (count _a) == (count _b);
        if (_ok) then {
            { if ((!(_x in _b)) || {!((_b get _x) isEqualTo _y)}) then { _ok = false; }; } forEach _a;
        };
        _ok
    };
    // One read both ways; "" when they agree, else what differs.
    private _cmp269 = {
        params ["_ent", "_kind", "_cls", "_det"];
        private _fast = [_ent, _kind, _cls, _det] call EEM_fnc_genRead;
        private _fd = +(missionNamespace getVariable ["EEM_genDrops", createHashMap]);
        private _rr = [_ent, _kind, _cls, _det] call _ref269;
        private _diff = "";
        if (!([_fast, _rr select 0] call _same269)) then { _diff = format ["%1 values: fast %2 keys, reference %3", _kind, count _fast, count (_rr select 0)]; };
        if ((_diff == "") && {_det} && {!([_fd, _rr select 1] call _same269)}) then { _diff = format ["%1 drops: fast %2, reference %3", _kind, keys _fd, keys (_rr select 1)]; };
        _diff
    };
    private _p269 = [269] call EEM_fnc_atPos;
    private _made269 = [];
    private _ents269 = [];
    private _man269 = create3DENEntity ["Object", "B_Soldier_F", _p269];
    if (isNil "_man269") then { _man269 = objNull; };
    private _grp269 = grpNull;
    if (!isNull _man269) then {
        _made269 pushBack _man269;
        _ents269 pushBack [_man269, "Object", "B_Soldier_F"];
        _grp269 = group _man269;
        if (!isNull _grp269) then { _ents269 pushBack [_grp269, "Group", ""]; };
    };
    private _veh269 = create3DENEntity ["Object", "B_MRAP_01_F", [(_p269 select 0) + 8, (_p269 select 1), 0], true];
    if (isNil "_veh269") then { _veh269 = objNull; };
    if (!isNull _veh269) then { _made269 pushBack _veh269; _ents269 pushBack [_veh269, "Object", "B_MRAP_01_F"]; };
    private _veh269b = create3DENEntity ["Object", "B_MRAP_01_F", [(_p269 select 0) + 16, (_p269 select 1), 0], true];
    if (isNil "_veh269b") then { _veh269b = objNull; };
    if (!isNull _veh269b) then { _made269 pushBack _veh269b; };
    // A module with arguments when this game has one, else the plain logic.
    private _lcls269 = "Logic";
    if (isClass (configFile >> "CfgVehicles" >> "ModuleCurator_F" >> "Arguments")) then { _lcls269 = "ModuleCurator_F"; };
    private _log269 = create3DENEntity ["Logic", _lcls269, [(_p269 select 0), (_p269 select 1) + 8, 0]];
    if (isNil "_log269") then { _log269 = objNull; };
    if (!isNull _log269) then { _made269 pushBack _log269; _ents269 pushBack [_log269, "Logic", _lcls269]; };
    private _trg269 = create3DENEntity ["Trigger", "EmptyDetector", [(_p269 select 0) + 8, (_p269 select 1) + 8, 0]];
    if (isNil "_trg269") then { _trg269 = objNull; };
    if (!isNull _trg269) then { _made269 pushBack _trg269; _ents269 pushBack [_trg269, "Trigger", "EmptyDetector"]; };
    private _mk269 = create3DENEntity ["Marker", "mil_dot", [(_p269 select 0) + 16, (_p269 select 1) + 8, 0]];
    if (isNil "_mk269") then { _mk269 = ""; };
    if (!(_mk269 isEqualType "")) then { _mk269 = ""; };
    if (_mk269 != "") then { _ents269 pushBack [_mk269, "Marker", "mil_dot"]; };
    // A waypoint is made with the binary form only (AT61).
    private _wp269 = [];
    if (!isNull _grp269) then {
        private _w = _grp269 create3DENEntity ["Waypoint", "Move", [(_p269 select 0), (_p269 select 1) + 16, 0]];
        if (!isNil "_w") then { if ([_w] call EEM_fnc_entAlive) then { _wp269 = _w; }; };
    };
    if ((count _wp269) == 2) then { _ents269 pushBack [_wp269, "Waypoint", "Move"]; };
    private _kinds269 = [];
    { _kinds269 pushBackUnique (_x select 1); } forEach _ents269;

    private _init269 = missionNamespace getVariable ["EEM_allowInit", false];
    private _uon269 = missionNamespace getVariable ["EEM_unsyncedOn", true];
    missionNamespace setVariable ["EEM_unsyncedOn", true];
    private _diffs = [];
    private _runs = 0;
    {
        missionNamespace setVariable ["EEM_allowInit", _x];
        {
            private _row = _x;
            {
                private _d = [(_row select 0), (_row select 1), (_row select 2), _x] call _cmp269;
                _runs = _runs + 1;
                if (_d != "") then { _diffs pushBack format ["%1 (allowInit=%2 detect=%3)", _d, missionNamespace getVariable ["EEM_allowInit", false], _x]; };
            } forEach [false, true];
        } forEach _ents269;
    } forEach [false, true];
    missionNamespace setVariable ["EEM_allowInit", false];

    // A shape rule the value breaks and a neverSend entry, on two attributes the vehicle really has,
    // in the live tables (removed after): both reads must hold them back for the same reason.
    private _ruled = "";
    private _nevered = "";
    if (!isNull _veh269) then {
        private _have = keys ([_veh269, "Object", "B_MRAP_01_F", false] call EEM_fnc_genRead);
        _have = _have select { (_x != "_layer") && {(_x != "unitLoadout")} };
        if ((count _have) >= 2) then {
            _ruled = _have select 0;
            _nevered = _have select 1;
        };
    };
    private _ruleOk = false;
    if (_ruled != "") then {
        private _rm = missionNamespace getVariable ["EEM_compatRuleMap", createHashMap];
        private _nm = missionNamespace getVariable ["EEM_compatNeverMap", createHashMap];
        private _rk = toLower ("object|" + _ruled);
        private _nk = toLower ("object|" + _nevered);
        private _rv = ([_veh269, "Object", "B_MRAP_01_F", false] call EEM_fnc_genRead) getOrDefault [_ruled, ""];
        private _shape = "string";
        if (_rv isEqualType "") then { _shape = "number"; };
        private _svR = _rm getOrDefault [_rk, nil];
        private _svN = _nm getOrDefault [_nk, nil];
        _rm set [_rk, [_shape, "", "EEM_AT"]];
        _nm set [_nk, "EEM_AT"];
        private _dR = [_veh269, "Object", "B_MRAP_01_F", true] call _cmp269;
        private _fastR = [_veh269, "Object", "B_MRAP_01_F", true] call EEM_fnc_genRead;
        private _dropR = +(missionNamespace getVariable ["EEM_genDrops", createHashMap]);
        if (isNil "_svR") then { _rm deleteAt _rk; } else { _rm set [_rk, _svR]; };
        if (isNil "_svN") then { _nm deleteAt _nk; } else { _nm set [_nk, _svN]; };
        _ruleOk = (_dR == "") && {!(_ruled in _fastR)} && {!(_nevered in _fastR)} && {(((_dropR getOrDefault [_ruled, []]) param [1, ""]) == "sheet")} && {(((_dropR getOrDefault [_nevered, []]) param [1, ""]) == "sheet")};
        if (_dR != "") then { _diffs pushBack format ["with a sheet entry: %1", _dR]; };
    };

    // Cost, on the soldier (the kind with the most attributes): 20 reads each way, so the timer's
    // step (4.33) stays small against the total.
    private _cost269 = "no soldier";
    private _nAttr = 0;
    private _nFull = 0;
    private _nEmpty = 0;
    if (!isNull _man269) then {
        private _spec = ["Object", "B_Soldier_F"] call EEM_fnc_attrSpec;
        _nAttr = count _spec;
        _nFull = count ([_man269, "Object", "B_Soldier_F", true] call EEM_fnc_genRead);
        { if (([_man269, (_x select 0), []] call EEM_fnc_attrOr) isEqualTo []) then { _nEmpty = _nEmpty + 1; }; } forEach _spec;
        private _t = diag_tickTime;
        for "_i" from 1 to 20 do { [_man269, "Object", "B_Soldier_F", true] call EEM_fnc_genRead; };
        private _tFast = (diag_tickTime - _t) / 20;
        _t = diag_tickTime;
        for "_i" from 1 to 20 do { [_man269, "Object", "B_Soldier_F", true] call _ref269; };
        private _tRef = (diag_tickTime - _t) / 20;
        _t = diag_tickTime;
        for "_i" from 1 to 20 do { { _man269 get3DENAttribute (_x select 0); } forEach _spec; };
        private _tBare = (diag_tickTime - _t) / 20;
        _cost269 = format ["soldier attrs=%1 nonEmpty=%2 readEmpty=%3 fast=%4ms reference=%5ms bareGet3DENAttribute=%6ms uptime=%7s", _nAttr, _nFull, _nEmpty, _tFast * 1000, _tRef * 1000, _tBare * 1000, round diag_tickTime];
    };
    // What a per-class cache of empty reads would rest on: do two vehicles of one class read empty
    // on the same attributes? Logged only; nothing caches them (docs/dev/sync.md).
    private _emptySame = "n/a";
    if ((!isNull _veh269) && {!isNull _veh269b}) then {
        private _specV = ["Object", "B_MRAP_01_F"] call EEM_fnc_attrSpec;
        private _ea = (_specV select { ([_veh269, (_x select 0), []] call EEM_fnc_attrOr) isEqualTo [] }) apply { _x select 0 };
        private _eb = (_specV select { ([_veh269b, (_x select 0), []] call EEM_fnc_attrOr) isEqualTo [] }) apply { _x select 0 };
        _emptySame = format ["%1 (%2 and %3 of %4)", _ea isEqualTo _eb, count _ea, count _eb, count _specV];
    };
    missionNamespace setVariable ["EEM_allowInit", _init269];
    missionNamespace setVariable ["EEM_unsyncedOn", _uon269];
    // Groups first: deleting the soldier alone has left its group behind (fn_atAction).
    if (!isNull _grp269) then { delete3DENEntities [_grp269]; };
    if (_mk269 != "") then { delete3DENEntities [_mk269]; };
    delete3DENEntities (_made269 select { !isNull _x });
    private _l269c = format ["kinds=%1 reads=%2 sheetEntry=%3 (rule on %4, neverSend on %5) | %6 | sameEmptyAttrsOnTwoMraps=%7", _kinds269, _runs, _ruleOk, _ruled, _nevered, _cost269, _emptySame];
    diag_log text format ["[EEM-AT] AT269c inline read: %1 differences=%2", _l269c, _diffs];
    ["AT269c.inlineReadSame", ((count _diffs) == 0) && {_ruleOk} && {(count _kinds269) >= 5}, format ["%1 differences=%2", _l269c, _diffs]] call EEM_fnc_atCheck;

    // Put everything back.
    delete3DENEntities (_made select { [_x] call EEM_fnc_entAlive });
    if (isNil "_svSpec") then { _specCache deleteAt _ck; } else { _specCache set [_ck, _svSpec]; };
    if (isNil "_svDrop") then { _dropMap deleteAt _ck; } else { _dropMap set [_ck, _svDrop]; };
    missionNamespace setVariable ["EEM_allowInit", _svInit];
    missionNamespace setVariable ["EEM_unsyncedCap", _svCap];
    missionNamespace setVariable ["EEM_unsyncedOn", _svOn];
    uiNamespace setVariable ["EEM_userEditAt", _svUser];
    uiNamespace setVariable ["EEM_unsyncedNewAt", _svNew];
    uiNamespace setVariable ["EEM_unsynced", _svRec];
    uiNamespace setVariable ["EEM_unsyncedCount", count _svRec];
    (missionNamespace getVariable ["EEM_unsyncedChurn", createHashMap]) deleteAt "Object|name";
    true
