    // Autotest cases AT315-AT319, AT324-AT327: sync gaps found by tracing every Eden category,
    //   then the transport: AT319 long JSON strings, AT324 a bridge chunk through fn_onNetFrame,
    //   AT325 a gap the replays never fill.
    //   AT315 marker icon (class) change, AT316 trigger / module links, AT317 waypoint "order"
    //   is not a generic attribute, AT318 edits to a waypoint parked until its group exists.
    // Called from fn_atCoverage. Every entity made here is deleted at the end; nothing is sent.
    // A case whose precondition the engine refuses is a SKIP with the reason, never a PASS.
    private _made = [];

    // AT315 - a marker's icon (its class). The 0.6.0 run (10:28) measured that the itemClass
    // write is refused (read back mil_dot), so fn_markerSetClass recreates the marker when needed.
    //   AT315a  a local class change, whichever form the engine took (same id, or a new marker at
    //           the same place), is captured as ONE entity.type objectType for the SAME uuid: the
    //           capture pipeline of captureDiff (update ops, or delete + create coalesced by
    //           coalesceSwaps) run on these two markers only.
    //   AT315b  the peer path (applyType) gives the twin the class, its name and its text, and the
    //           twin's uuid still resolves.
    private _p158 = [158] call EEM_fnc_atPos;
    private _m158 = create3DENEntity ["Marker", "mil_dot", _p158];
    private _n158 = create3DENEntity ["Marker", "mil_dot", [(_p158 select 0) + 6, (_p158 select 1), 0]];
    if (isNil "_m158") then { _m158 = ""; };
    if (isNil "_n158") then { _n158 = ""; };
    if (!([_m158] call EEM_fnc_entAlive) || {!([_n158] call EEM_fnc_entAlive)}) then {
        ["AT315a.markerClassOp", false, "create3DENEntity Marker returned nothing", "this build did not create the test markers"] call EEM_fnc_atCheck;
        ["AT315b.markerClassApplied", false, "no test marker", "this build did not create the test markers"] call EEM_fnc_atCheck;
    } else {
        _made pushBack _m158;
        _made pushBack _n158;
        _n158 set3DENAttribute ["text", "EEM at158"];
        private _b0 = call EEM_fnc_snapshotLocal;
        private _k0 = str (get3DENEntityID _m158);
        private _u158 = [(get3DENEntityID _m158)] call EEM_fnc_uuidOfEden;
        private _v158 = [(get3DENEntityID _n158)] call EEM_fnc_uuidOfEden;
        private _nn158 = [_n158, "markerName", ""] call EEM_fnc_attrOr;
        // AT315a: the local change, then the capture of exactly these keys.
        private _loc = [_m158, "mil_flag"] call EEM_fnc_markerSetClass;
        if ([(_loc select 0)] call EEM_fnc_entAlive) then { _made pushBack (_loc select 0); };
        private _now158 = call EEM_fnc_snapshotLocal;
        private _base158 = createHashMap;
        private _rec0 = _b0 getOrDefault [_k0, []];
        if ((count _rec0) >= 5) then { _base158 set [_k0, _rec0]; };
        private _nowOnly = createHashMap;
        private _k1 = str (_loc select 3);
        private _rec1 = _now158 getOrDefault [_k1, []];
        if ((count _rec1) >= 5) then { _nowOnly set [_k1, _rec1]; };
        private _ops158 = [];
        private _cK = [];
        private _dR = [];
        {
            private _o = _base158 getOrDefault [_x, []];
            if ((count _o) == 0) then {
                _ops158 pushBack (createHashMapFromArray [["type", "entity.create"], ["entityId", (_y select 0)]]);
                _cK pushBack _x;
            } else {
                if ((_o select 1) != (_y select 1)) then { _ops158 append (["at158", _o, _y] call EEM_fnc_makeUpdateOps); };
            };
        } forEach _nowOnly;
        {
            if (!(_x in _nowOnly)) then {
                _ops158 pushBack (createHashMapFromArray [["type", "entity.delete"], ["entityId", (_y select 0)]]);
                _dR pushBack _y;
            };
        } forEach _base158;
        [_ops158, _nowOnly, _base158, _cK, _dR] call EEM_fnc_coalesceSwaps;
        private _ot158 = "";
        private _ou158 = "";
        private _other158 = 0;
        {
            if ((_x getOrDefault ["type", ""]) == "entity.type") then {
                _ot158 = (_x getOrDefault ["payload", createHashMap]) getOrDefault ["objectType", ""];
                _ou158 = _x getOrDefault ["entityId", ""];
            } else {
                if ((_x getOrDefault ["type", ""]) in ["entity.create", "entity.delete"]) then { _other158 = _other158 + 1; };
            };
        } forEach _ops158;
        private _cls158 = "";
        if ([(_loc select 0)] call EEM_fnc_entAlive) then { _cls158 = [(_loc select 0), "itemClass", ""] call EEM_fnc_attrOr; };
        diag_log text format ["[EEM-AT] AT315 measure: local form=%1 id %2 -> %3 class read=%4 ops=%5", _loc select 1, _loc select 2, _loc select 3, _cls158, count _ops158];
        if (!(_cls158 isEqualTo "mil_flag")) then {
            ["AT315a.markerClassOp", false, format ["form=%1 class read=%2", _loc select 1, _cls158], "neither the itemClass write nor the recreate gave the marker the new class in this build"] call EEM_fnc_atCheck;
        } else {
            ["AT315a.markerClassOp", (_ot158 isEqualTo "mil_flag") && {(_ou158 isEqualTo _u158)} && {(_other158 == 0)}, format ["form=%1 objectType sent=%2 uuid kept=%3 create/delete left=%4 ops=%5", _loc select 1, _ot158, (_ou158 isEqualTo _u158), _other158, count _ops158]] call EEM_fnc_atCheck;
        };
        // AT315b: the peer path on the twin.
        private _r158 = false;
        isNil { _r158 = [_v158, createHashMapFromArray [["objectType", "mil_flag"]]] call EEM_fnc_applyType; };
        private _b158 = [_v158] call EEM_fnc_edenAny;
        private _tc158 = "";
        private _tn158 = "";
        private _tt158 = "";
        if ([_b158] call EEM_fnc_entAlive) then {
            _tc158 = [_b158, "itemClass", ""] call EEM_fnc_attrOr;
            _tn158 = [_b158, "markerName", ""] call EEM_fnc_attrOr;
            _tt158 = [_b158, "text", ""] call EEM_fnc_attrOr;
            _made pushBack _b158;
        };
        ["AT315b.markerClassApplied", (_r158 isEqualTo true) && {(_tc158 isEqualTo "mil_flag")} && {(_tn158 isEqualTo _nn158)} && {(_tt158 isEqualTo "EEM at158")}, format ["result=%1 twin class=%2 name=%3 (want %4) text=%5", _r158, _tc158, _tn158, _nn158, _tt158]] call EEM_fnc_atCheck;
    };

    // AT316 - trigger-trigger, module-module and module-trigger Sync links are captured
    // (connKeys) and applied (applyConnAdd). Triggers and logics are objects for resolveAny,
    // so connRaw lists them; this proves it in the engine.
    private _p159 = [159] call EEM_fnc_atPos;
    private _t1 = create3DENEntity ["Trigger", "EmptyDetector", _p159];
    private _t2 = create3DENEntity ["Trigger", "EmptyDetector", [(_p159 select 0) + 6, (_p159 select 1), 0]];
    private _l1 = create3DENEntity ["Logic", "Logic", [(_p159 select 0), (_p159 select 1) + 6, 0]];
    private _l2 = create3DENEntity ["Logic", "Logic", [(_p159 select 0) + 6, (_p159 select 1) + 6, 0]];
    if ((isNil "_t1") || {isNil "_t2"} || {isNil "_l1"} || {isNil "_l2"}) then {
        ["AT316a.triggerTriggerLink", false, "a trigger or a logic was not created", "this build did not create the test triggers / logics"] call EEM_fnc_atCheck;
    } else {
        _made append [_t1, _t2, _l1, _l2];
        call EEM_fnc_snapshotLocal;
        private _ut1 = [(get3DENEntityID _t1)] call EEM_fnc_uuidOfEden;
        private _ut2 = [(get3DENEntityID _t2)] call EEM_fnc_uuidOfEden;
        private _ul1 = [(get3DENEntityID _l1)] call EEM_fnc_uuidOfEden;
        private _ul2 = [(get3DENEntityID _l2)] call EEM_fnc_uuidOfEden;
        add3DENConnection ["Sync", [_t1], _t2];
        add3DENConnection ["Sync", [_l1], _l2];
        add3DENConnection ["Sync", [_l1], _t1];
        diag_log text format ["[EEM-AT] AT316 measure: connections t1=%1 l1=%2", get3DENConnections _t1, get3DENConnections _l1];
        private _keys159 = call EEM_fnc_connKeys;
        private _cases = [["AT316a.triggerTriggerLink", _ut1, _ut2], ["AT316b.moduleModuleLink", _ul1, _ul2], ["AT316c.moduleTriggerLink", _ul1, _ut1]];
        private _ends = [[_t1, _t2], [_l1, _l2], [_l1, _t1]];
        private _present = [];
        {
            private _kv = ["Sync", (_x select 1), (_x select 2)] call EEM_fnc_connKey;
            private _in = (_kv select 0) in _keys159;
            _present pushBack _in;
            // Judged only when Eden holds the link: capture is the case, not add3DENConnection.
            private _pe = _ends select _forEachIndex;
            private _held = ((get3DENConnections (_pe select 0)) findIf { ((_x select 0) == "Sync") && {(_x select 1) isEqualTo (_pe select 1)} }) >= 0;
            private _why = "";
            if (!_held) then { _why = "Eden did not keep this link (see the AT316 measure line)"; };
            [(_x select 0), _in, format ["key=%1 captured=%2 links=%3 held by Eden=%4", _kv select 0, _in, count _keys159, _held], _why] call EEM_fnc_atCheck;
        } forEach _cases;
        // Apply: remove the three links, then replay them the way a peer receives them.
        remove3DENConnection ["Sync", [_t1], _t2];
        remove3DENConnection ["Sync", [_l1], _l2];
        remove3DENConnection ["Sync", [_l1], _t1];
        private _back = 0;
        isNil {
            {
                [createHashMapFromArray [["connection", "Sync"], ["from", (_x select 1)], ["to", (_x select 2)]]] call EEM_fnc_applyConnAdd;
            } forEach _cases;
        };
        private _keys159b = call EEM_fnc_connKeys;
        {
            private _kv2 = ["Sync", (_x select 1), (_x select 2)] call EEM_fnc_connKey;
            if ((_kv2 select 0) in _keys159b) then { _back = _back + 1; };
        } forEach _cases;
        private _want = count (_present select { _x });
        private _why316 = "";
        if (_want == 0) then { _why316 = "no link was captured in AT316a-c, nothing to replay"; };
        ["AT316d.trigModLinksApplied", (_want > 0) && {(_back == _want)}, format ["applied back %1 of %2 captured links", _back, _want], _why316] call EEM_fnc_atCheck;
    };

    // AT317 - a waypoint's "order" is its route rank (wpIndex): never a generic attribute, or a
    // rebuild writes the old rank back (the AT98b read-back mismatch of the 0.6.0 run).
    private _sp160 = ["Waypoint", "Move"] call EEM_fnc_attrSpec;
    private _has160 = false;
    { if ((toLower (_x select 0)) == "order") then { _has160 = true; }; } forEach _sp160;
    ["AT317.wpOrderNotGeneric", !_has160 && {((count _sp160) > 0)}, format ["generic waypoint attributes=%1 order listed=%2", count _sp160, _has160]] call EEM_fnc_atCheck;

    // AT318 - an edit for a waypoint whose create waits for its group is folded into the parked
    // create, not skipped as "entity unresolved" and lost.
    private _u161 = call EEM_fnc_newUuid;
    private _pk161 = [];
    private _at161 = "?";
    private _cl161 = "?";
    private _gone161 = false;
    isNil {
        private _svPw = missionNamespace getVariable ["EEM_parkedWps", []];
        private _svQ = missionNamespace getVariable ["EEM_applyQueue", []];
        missionNamespace setVariable ["EEM_parkedWps", []];
        [_u161, createHashMapFromArray [["kind", "Waypoint"], ["class", "Move"], ["group", "ent_at161_nogroup"], ["position", [0, 0, 0]], ["attrs", createHashMap]]] call EEM_fnc_applyCreateWaypoint;
        missionNamespace setVariable ["EEM_applyQueue", [["entity.attribute", _u161, createHashMapFromArray [["key", "x.behaviour"], ["value", "COMBAT"]]]]];
        call EEM_fnc_applyDispatch;
        missionNamespace setVariable ["EEM_applyQueue", [["entity.type", _u161, createHashMapFromArray [["waypointType", "SAD"]]]]];
        call EEM_fnc_applyDispatch;
        _pk161 = missionNamespace getVariable ["EEM_parkedWps", []];
        if ((count _pk161) == 1) then {
            _at161 = ((_pk161 select 0) select 1) getOrDefault ["attrs", createHashMap];
            _at161 = _at161 getOrDefault ["x.behaviour", "?"];
            _cl161 = ((_pk161 select 0) select 1) getOrDefault ["class", "?"];
        };
        missionNamespace setVariable ["EEM_applyQueue", [["entity.delete", _u161, createHashMap]]];
        call EEM_fnc_applyDispatch;
        _gone161 = ((count (missionNamespace getVariable ["EEM_parkedWps", []])) == 0);
        missionNamespace setVariable ["EEM_parkedWps", _svPw];
        missionNamespace setVariable ["EEM_applyQueue", _svQ];
    };
    ["AT318.parkedWaypointKeepsEdits", (_at161 isEqualTo "COMBAT") && {(_cl161 isEqualTo "SAD")} && _gone161, format ["parked=%1 behaviour=%2 class=%3 deleteDropsIt=%4", count _pk161, _at161, _cl161, _gone161]] call EEM_fnc_atCheck;

    // AT319 - long strings decode, and fast. The engine stops an unscheduled while loop after
    // 10000 rounds (the parse runs in isNil), which cut every bridge chunk on 2026-12-14. The
    // times are logged for the record (diag_tickTime, AGENTS.md 4.33: uptime is in the line).
    private _s319a = "";
    private _s319b = "";
    private _blk319 = "";
    for "_i" from 1 to 100 do { _blk319 = _blk319 + "x"; };
    for "_i" from 1 to 120 do { _s319a = _s319a + _blk319; };
    _blk319 = "";
    for "_i" from 1 to 200 do { _blk319 = _blk319 + "ab""c/d/e"; };
    for "_i" from 1 to 100 do { _s319b = _s319b + _blk319; };
    private _j319a = [createHashMapFromArray [["s", _s319a]]] call EEM_fnc_msgToJson;
    private _j319b = [createHashMapFromArray [["s", _s319b]]] call EEM_fnc_msgToJson;
    private _t319 = diag_tickTime;
    private _r319a = [_j319a] call EEM_fnc_jsonParse;
    private _ms319a = (diag_tickTime - _t319) * 1000;
    _t319 = diag_tickTime;
    private _r319b = [_j319b] call EEM_fnc_jsonParse;
    private _ms319b = (diag_tickTime - _t319) * 1000;
    private _ok319a = (!isNil "_r319a") && {_r319a isEqualType createHashMap} && {(_r319a getOrDefault ["s", ""]) isEqualTo _s319a};
    private _ok319b = (!isNil "_r319b") && {_r319b isEqualType createHashMap} && {(_r319b getOrDefault ["s", ""]) isEqualTo _s319b};
    diag_log text format ["[EEM] AT319: jsonParse %1 chars in %2 ms, %3 chars (with escapes) in %4 ms, uptime %5 s", count _s319a, _ms319a toFixed 1, count _s319b, _ms319b toFixed 1, round diag_tickTime];
    ["AT319a.json12000", _ok319a, format ["%1 chars back whole=%2 in %3 ms", count _s319a, _ok319a, _ms319a toFixed 1]] call EEM_fnc_atCheck;
    ["AT319b.json200000", _ok319b, format ["%1 chars back whole=%2 in %3 ms", count _s319b, _ok319b, _ms319b toFixed 1]] call EEM_fnc_atCheck;

    // AT324 - a full-size bridge chunk through the real entry point: a message carrying an 18000
    // character chunk of JSON text (quotes in it, as a Deformer state has), serialised, split into
    // server frag frames, wrapped in a poll payload and given to fn_onNetFrame. It must reach
    // fn_dispatchMsg whole, and count no undecodable frame.
    private _c320 = "";
    _blk319 = "";
    for "_i" from 1 to 100 do { _blk319 = _blk319 + "{""k"":[1,2],""v"":""t""},"; };
    for "_i" from 1 to 8 do { _c320 = _c320 + _blk319; };
    _c320 = _c320 select [0, 18000];
    private _m320 = [createHashMapFromArray [["v", 1], ["kind", "at324.probe"], ["value", _c320]]] call EEM_fnc_msgToJson;
    private _parts320 = [];
    private _np320 = ceil ((count _m320) / 7000);
    for "_i" from 0 to (_np320 - 1) do {
        _parts320 pushBack ([createHashMapFromArray [["v", 1], ["kind", "frag"], ["fragId", "at324"], ["i", _i], ["n", _np320], ["part", _m320 select [_i * 7000, 7000]]]] call EEM_fnc_msgToJson);
    };
    private _bad320 = missionNamespace getVariable ["EEM_netBadFrames", 0];
    private _say320 = missionNamespace getVariable ["EEM_netBadSaidAt", -100];
    missionNamespace setVariable ["EEM_lastMsgKind", ""];
    isNil { ["[" + (_parts320 joinString ",") + "]"] call EEM_fnc_onNetFrame; };
    private _k320 = missionNamespace getVariable ["EEM_lastMsgKind", ""];
    private _bad320b = missionNamespace getVariable ["EEM_netBadFrames", 0];
    ["AT324.bridgeChunkFrame", (_k320 isEqualTo "at324.probe") && {_bad320b == _bad320}, format ["chunk %1 chars, message %2 chars in %3 frag(s), routed=%4, undecodable frames %5 -> %6", count _c320, count _m320, _np320, _k320, _bad320, _bad320b]] call EEM_fnc_atCheck;
    // A frame that does not decode is counted (and told once), never silent.
    isNil { ["[{""v"":1,""kind"":""at324"",""s"":""cut here"] call EEM_fnc_onNetFrame; };
    ["AT324b.badFrameCounted", ((missionNamespace getVariable ["EEM_netBadFrames", 0]) == (_bad320b + 1)), format ["undecodable frames %1 -> %2", _bad320b, missionNamespace getVariable ["EEM_netBadFrames", 0]]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_netBadFrames", _bad320];
    missionNamespace setVariable ["EEM_netBadSaidAt", _say320];

    // AT325 - a gap the replays never fill does not freeze the line, and a slow replay is waited for.
    // A parked op far ahead (its id already seen, so applying it changes nothing in Eden) and a
    // limit of 2 unfilled replays. AT325a: three requests with no frame in between (a replay still
    // on its way) skip nothing. AT325b: frames arriving between requests (the replay came, the gap
    // stayed open) skip the gap on the third request: the watermark moves to the op's prev.
    // State is put back in the same unscheduled block, so no real op can slip in between.
    private _r325 = [];
    isNil {
        private _svLast = missionNamespace getVariable ["EEM_lastApplied", 0];
        private _svPend = missionNamespace getVariable ["EEM_pendingOps", createHashMap];
        private _svSeen = +(missionNamespace getVariable ["EEM_seenOpIds", []]);
        private _svReq = missionNamespace getVariable ["EEM_lastSyncReq", -10];
        private _svSkips = missionNamespace getVariable ["EEM_gapSkips", 0];
        private _svIn = missionNamespace getVariable ["EEM_opsInCount", 0];
        private _op = createHashMapFromArray [["operationId", "at325-op"], ["clientId", "at325-peer"], ["entityId", "at325"], ["type", "entity.update"], ["revision", _svLast + 1000], ["prev", _svLast + 999], ["payload", createHashMap]];
        private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
        _seen pushBack "at325-op";
        missionNamespace setVariable ["EEM_seenOpIds", _seen];
        missionNamespace setVariable ["EEM_pendingOps", createHashMapFromArray [[str (_svLast + 1000), _op]]];
        missionNamespace setVariable ["EEM_GAP_TRIES", 2];
        // a: nothing arrives between the requests.
        missionNamespace setVariable ["EEM_gapAt", -1];
        missionNamespace setVariable ["EEM_gapMark", []];
        for "_i" from 1 to 3 do {
            missionNamespace setVariable ["EEM_lastSyncReq", -10];
            [] call EEM_fnc_requestSync;
        };
        _r325 pushBack [missionNamespace getVariable ["EEM_lastApplied", 0], count (missionNamespace getVariable ["EEM_pendingOps", createHashMap])];
        // b: frames arrive between the requests and the gap stays open.
        missionNamespace setVariable ["EEM_gapAt", -1];
        missionNamespace setVariable ["EEM_gapMark", []];
        for "_i" from 1 to 3 do {
            missionNamespace setVariable ["EEM_lastSyncReq", -10];
            [] call EEM_fnc_requestSync;
            missionNamespace setVariable ["EEM_opsInCount", (missionNamespace getVariable ["EEM_opsInCount", 0]) + 1];
        };
        _r325 append [missionNamespace getVariable ["EEM_lastApplied", 0], _svLast + 999, count (missionNamespace getVariable ["EEM_pendingOps", createHashMap]), (missionNamespace getVariable ["EEM_gapSkips", 0]) - _svSkips, _svLast];
        missionNamespace setVariable ["EEM_lastApplied", _svLast];
        missionNamespace setVariable ["EEM_pendingOps", _svPend];
        missionNamespace setVariable ["EEM_seenOpIds", _svSeen];
        missionNamespace setVariable ["EEM_lastSyncReq", _svReq];
        missionNamespace setVariable ["EEM_gapSkips", _svSkips];
        missionNamespace setVariable ["EEM_opsInCount", _svIn];
        missionNamespace setVariable ["EEM_GAP_TRIES", nil];
        missionNamespace setVariable ["EEM_gapAt", -1];
        missionNamespace setVariable ["EEM_gapTries", 0];
        missionNamespace setVariable ["EEM_gapMark", []];
    };
    ["AT325a.slowReplayWaited", (((_r325 select 0) select 0) == (_r325 select 5)) && {((_r325 select 0) select 1) == 1}, format ["no frame between 3 requests: watermark %1 (was %2), parked %3", (_r325 select 0) select 0, _r325 select 5, (_r325 select 0) select 1]] call EEM_fnc_atCheck;
    ["AT325b.gapSkippedAfterReplays", ((_r325 select 1) == (_r325 select 2)) && {(_r325 select 3) == 0} && {(_r325 select 4) == 1}, format ["watermark %1 (want %2), parked left %3, skips %4", _r325 select 1, _r325 select 2, _r325 select 3, _r325 select 4]] call EEM_fnc_atCheck;

    // AT327 - a sweep whose time is up reads every entity all the same. Four soldiers, the last of the
    // reading order selected, the three others changed as an Eden undo would, and no time at all: each
    // pass reads the selection and one more. The cursor once went past entities nobody had read, and
    // their change was never sent (AT82, 2026-12-22).
    private _p327 = [175] call EEM_fnc_atPos;
    private _u327 = [];
    for "_i" from 0 to 3 do {
        private _e = create3DENEntity ["Object", "B_Soldier_F", [(_p327 select 0) + (_i * 3), _p327 select 1, 0]];
        if (!isNil "_e") then { if ([_e] call EEM_fnc_entAlive) then { _u327 pushBack _e; _made pushBack _e; }; };
    };
    if ((count _u327) != 4) then {
        ["AT327.sweepReadsAll", false, "create3DENEntity made too few soldiers", "this build did not create the test soldiers"] call EEM_fnc_atCheck;
    } else {
        private _got327 = [];
        private _want327 = [];
        private _passes327 = 0;
        isNil {
            private _names = ["EEM_baseline", "EEM_genBase", "EEM_genCursor", "EEM_genSweepLeft", "EEM_genBudgetSec", "EEM_genSweepBudgetSec", "EEM_genAdoptTries", "EEM_captureTimer"];
            private _kept = _names apply { [_x, missionNamespace getVariable _x] };
            private _sel = get3DENSelected "Object";
            private _ids = _u327 apply { str (get3DENEntityID _x) };
            private _all = call EEM_fnc_snapshotLocal;
            private _four = createHashMap;
            { if (_x in _ids) then { _four set [_x, _y]; }; } forEach _all;
            set3DENSelected [];
            missionNamespace setVariable ["EEM_baseline", _four];
            missionNamespace setVariable ["EEM_genBase", createHashMap];
            missionNamespace setVariable ["EEM_genCursor", 0];
            missionNamespace setVariable ["EEM_genSweepLeft", 0];
            missionNamespace setVariable ["EEM_genBudgetSec", 30];
            // First reads: adopted, nothing to send.
            call EEM_fnc_genCapture;
            private _order = keys _four;
            {
                private _ent = _u327 select (_ids find _x);
                if (_forEachIndex < 3) then {
                    _ent set3DENAttribute ["skill", 0.2];
                    _want327 pushBack ((_four get _x) select 0);
                } else {
                    set3DENSelected [_ent];
                };
            } forEach _order;
            missionNamespace setVariable ["EEM_genCursor", 0];
            missionNamespace setVariable ["EEM_genSweepLeft", 4];
            missionNamespace setVariable ["EEM_genBudgetSec", -1];
            missionNamespace setVariable ["EEM_genSweepBudgetSec", -1];
            for "_i" from 1 to 8 do {
                if ((missionNamespace getVariable ["EEM_genSweepLeft", 0]) <= 0) exitWith {};
                _passes327 = _i;
                { if (((_x get "payload") getOrDefault ["key", ""]) isEqualTo "a.skill") then { _got327 pushBackUnique (_x get "entityId"); }; } forEach (call EEM_fnc_genCapture);
            };
            set3DENSelected _sel;
            { missionNamespace setVariable _x; } forEach _kept;
        };
        _got327 sort true;
        _want327 sort true;
        ["AT327.sweepReadsAll", ((count _want327) == 3) && {_got327 isEqualTo _want327}, format ["changes found on %1 of %2 soldiers in %3 passes with no time left", count _got327, count _want327, _passes327]] call EEM_fnc_atCheck;
    };

    // Cleanup, then a fresh baseline so nothing made here is announced later.
    // A marker is a name: one fn_markerSetClass recreated is listed under the same name, and a
    // name that no longer exists is left out.
    private _mks = all3DENEntities select 5;
    private _del = [];
    { if (([_x] call EEM_fnc_entAlive) && {!(_x isEqualType "") || {(_x in _mks)}}) then { _del pushBackUnique _x; }; } forEach _made;
    if ((count _del) > 0) then { isNil { delete3DENEntities _del; }; };
    isNil { missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal]; call EEM_fnc_connRebase; };

    // AT326 - ages shown in the dock ("... min ago"): fn_ageMin turns an age in seconds into
    // minutes, or -1 when it cannot be told. A time of 0 against an epoch clock, a time in seconds
    // read as milliseconds, garbage and a far-future time give -1 (the line shows nothing); a
    // peer clock a few seconds ahead gives 0, never a negative or huge count.
    private _now326 = 1765800000;
    private _r326 = [
        [_now326 - 0] call EEM_fnc_ageMin,
        [(_now326 * 1000) - _now326] call EEM_fnc_ageMin,
        [-5] call EEM_fnc_ageMin,
        [-86400] call EEM_fnc_ageMin,
        [125] call EEM_fnc_ageMin,
        ["12"] call EEM_fnc_ageMin,
        [0] call EEM_fnc_ageMin
    ];
    ["AT326.ageBounded", _r326 isEqualTo [-1, -1, 0, -1, 2, -1, 0], format ["time 0 / seconds as ms / 5 s ahead / a day ahead / 125 s / text / now = %1 (want [-1,-1,0,-1,2,-1,0])", _r326]] call EEM_fnc_atCheck;
    true
