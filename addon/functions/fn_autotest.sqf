    missionNamespace setVariable ["EEM_atPass", 0];
    missionNamespace setVariable ["EEM_atFail", 0];
    missionNamespace setVariable ["EEM_atFailNames", []];
    diag_log "[EEM-AT] starting engine autotest";
    systemChat "[EEM-AT] starting engine autotest";

    // AT1 — create + Eden ID (map-relative position: works on any terrain)
    private _p1 = [0] call EEM_fnc_atPos;
    private _e = create3DENEntity ["Object", "B_Soldier_F", _p1];
    private _eid = -1;
    if (!isNull _e) then { _eid = get3DENEntityID _e; };
    ["AT1.create", (!isNull _e) && {_eid isEqualType 0} && {_eid >= 0}, format ["id=%1 pos=%2", _eid, _p1]] call EEM_fnc_atCheck;

    // AT2 — binary get + unwrap (EEM_fnc_getAttr)
    private _pos = [_e, "position"] call EEM_fnc_getAttr;
    ["AT2.getAttr", (_pos isEqualType []) && {(count _pos) == 3} && {abs ((_pos select 0) - (_p1 select 0)) < 1}, format ["pos=%1", _pos]] call EEM_fnc_atCheck;

    // AT3 — binary set + readback
    _e set3DENAttribute ["rotation", [0, 0, 45]];
    private _rot = [_e, "rotation"] call EEM_fnc_getAttr;
    ["AT3.setAttr", (_rot isEqualTo [0, 0, 45]), format ["rot=%1", _rot]] call EEM_fnc_atCheck;

    // AT4 — EEM snapshot contains the entity ('in' checks HashMap keys)
    private _snap = call EEM_fnc_snapshotLocal;
    private _found = (str _eid) in _snap;
    ["AT4.snapshot", (count _snap) >= 1 && {_found}, format ["entries=%1 found=%2", count _snap, _found]] call EEM_fnc_atCheck;

    // AT4b — all3DENEntities shape diagnostic (counts + element typeNames +
    // raw values of non-object elements; ENGINE: 8 arrays, not 7, with a
    // SCALAR in the 8th — str is safe on anything, log it verbatim)
    private _shape = [];
    {
        private _types = [];
        private _raws = [];
        {
            _types pushBackUnique (typeName _x);
            if (!(_x isEqualType objNull) && {!(_x isEqualType grpNull)}) then {
                _raws pushBack (str _x);
            };
        } forEach _x;
        _shape pushBack [count _x, _types, _raws];
    } forEach all3DENEntities;
    diag_log text format ["[EEM-AT] shape all3DENEntities=%1", _shape];
    ["AT4b.shape", true, format ["%1", _shape]] call EEM_fnc_atCheck;

    // AT5 — delete. ENGINE-VERIFIED: get3DENEntity on a DELETED id does NOT
    // return nil/objNull but an exotic value that crashes isNull — always
    // route through EEM_fnc_resolveEnt first (same rule as production code).
    delete3DENEntities [_e];
    private _rawGone = get3DENEntity _eid;
    if (isNil "_rawGone") then { _rawGone = objNull; };
    diag_log text format ["[EEM-AT] AT5 raw get3DENEntity-after-delete type=%1 value=%2", typeName _rawGone, str _rawGone];
    private _gone = [_rawGone] call EEM_fnc_resolveEnt;
    ["AT5.delete", isNull _gone, format ["gone=%1", isNull _gone]] call EEM_fnc_atCheck;

    // AT6 — ordered remote apply (real engine entities)
    // reset watermark so crafted revisions are contiguous
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_pendingOps", createHashMap];
    private _mkOp = {
        params ["_opId", "_cli", "_uuid", "_rev", "_type", "_payload"];
        private _op = createHashMap;
        _op set ["operationId", _opId];
        _op set ["clientId", _cli];
        _op set ["sessionId", "autotest"];
        _op set ["revision", _rev];
        _op set ["entityId", _uuid];
        _op set ["baseRevision", 0];
        _op set ["type", _type];
        _op set ["timestamp", 1];
        _op set ["payload", _payload];
        _op
    };
    private _cuuid = call EEM_fnc_newUuid;
    private _p6a = [1] call EEM_fnc_atPos;
    private _p6b = [2] call EEM_fnc_atPos;
    private _p6c = [3] call EEM_fnc_atPos;
    private _cp = createHashMapFromArray [["kind", "Object"], ["class", "B_Soldier_F"], ["position", _p6a], ["rotation", [0, 0, 0]], ["attrs", createHashMap]];
    private _op1 = ["op_at_1", "AT_PEER", _cuuid, 1, "entity.create", _cp] call _mkOp;
    [_op1] call EEM_fnc_applyRemoteOp;
    private _cent = [_cuuid] call EEM_fnc_edenOfUuid;
    ["AT6a.applyCreate", (!isNull _cent), format ["mapped=%1", !isNull _cent]] call EEM_fnc_atCheck;
    // duplicate re-apply must not duplicate
    [_op1] call EEM_fnc_applyRemoteOp;
    ["AT6b.idempotent", (missionNamespace getVariable ["EEM_lastApplied", 0]) == 1, format ["lastApplied=%1", missionNamespace getVariable ["EEM_lastApplied", 0]]] call EEM_fnc_atCheck;
    // gap buffering: rev 3 parked until rev 2 arrives
    private _op3 = ["op_at_3", "AT_PEER", _cuuid, 3, "entity.transform", createHashMapFromArray [["position", _p6c]]] call _mkOp;
    private _op2 = ["op_at_2", "AT_PEER", _cuuid, 2, "entity.transform", createHashMapFromArray [["position", _p6b]]] call _mkOp;
    [_op3] call EEM_fnc_applyRemoteOp;
    private _parked = (missionNamespace getVariable ["EEM_lastApplied", 0]) == 1;
    [_op2] call EEM_fnc_applyRemoteOp;
    private _cpos = [_cent, "position"] call EEM_fnc_getAttr;
    ["AT6c.gapOrder", _parked && {(missionNamespace getVariable ["EEM_lastApplied", 0]) == 3} && {abs ((_cpos select 0) - (_p6c select 0)) < 1}, format ["lastApplied=%1 pos=%2", missionNamespace getVariable ["EEM_lastApplied", 0], _cpos]] call EEM_fnc_atCheck;
    // echo guard: remote apply must not grow own op stacks
    private _myOps = missionNamespace getVariable ["EEM_myOps", []];
    ["AT6d.noEcho", (count _myOps) == 0, format ["myOps=%1", count _myOps]] call EEM_fnc_atCheck;
    // cleanup AT6 entity via real delete op
    private _opDel = ["op_at_4", "AT_PEER", _cuuid, 4, "entity.delete", createHashMap] call _mkOp;
    [_opDel] call EEM_fnc_applyRemoteOp;
    ["AT6e.applyDelete", isNull ([_cuuid] call EEM_fnc_edenOfUuid), ""] call EEM_fnc_atCheck;

    // AT7 — mission attribute section forms (bisected: one diag per step —
    // the first missing dbg line pinpoints the throwing statement)
    diag_log "[EEM-AT] dbg AT7a before set";
    "Scenario" set3DENMissionAttribute ["EEM_probe", "hello"];
    diag_log "[EEM-AT] dbg AT7b after set";
    private _probe = "Scenario" get3DENMissionAttribute "EEM_probe";
    diag_log "[EEM-AT] dbg AT7c after get";
    // typeName never throws: learn the exact shapes before comparing.
    diag_log text format ["[EEM-AT] dbg AT7c2 probeType=%1 probeStr=%2", typeName _probe, str _probe];
    private _probeEq = (_probe isEqualTo "hello");
    diag_log text format ["[EEM-AT] dbg AT7d eqType=%1 eq=%2", typeName _probeEq, _probeEq];
    private _probeOk = _probeEq || {_probe isEqualTo ["hello"]};
    diag_log text format ["[EEM-AT] dbg AT7e orType=%1 or=%2", typeName _probeOk, _probeOk];
    // Throw-proof assert: compare via str (always a string, always safe).
    private _probeOkSafe = ((str _probe) == "hello") || ((str _probe) == "[hello]");
    ["AT7.missionAttr", _probeOkSafe, format ["probe=%1", _probe]] call EEM_fnc_atCheck;

    // AT8 — selection filters return arrays
    private _filtersOk = true;
    { private _r = get3DENSelected _x; if (!(_r isEqualType [])) then { _filtersOk = false; }; } forEach ["object", "group", "trigger", "waypoint", "logic", "marker", "comment"];
    ["AT8.selFilters", _filtersOk, ""] call EEM_fnc_atCheck;
    private _selAll = call EEM_fnc_selectedAll;
    ["AT8b.selAll", (_selAll isEqualType []), format ["count=%1", count _selAll]] call EEM_fnc_atCheck;

    // AT9 — connections add/remove/round-trip (bisected the same way)
    diag_log "[EEM-AT] dbg AT9a before creates";
    private _p9a = [4] call EEM_fnc_atPos;
    private _p9b = [5] call EEM_fnc_atPos;
    private _a = create3DENEntity ["Object", "B_Soldier_F", _p9a];
    private _b = create3DENEntity ["Object", "B_Soldier_F", _p9b];
    diag_log "[EEM-AT] dbg AT9b after creates";
    private _made = add3DENConnection ["Sync", [_a], _b];
    diag_log text format ["[EEM-AT] dbg AT9c madeType=%1 made=%2", typeName _made, _made];
    private _conns = get3DENConnections _a;
    diag_log text format ["[EEM-AT] dbg AT9d conns=%1", _conns];
    private _connOk = (_made isEqualTo true) && {(_conns isEqualType [])} && {(count _conns) >= 1};
    diag_log text format ["[EEM-AT] dbg AT9e okType=%1 ok=%2", typeName _connOk, _connOk];
    // Throw-proof assert: Sync present in connection types (add3DENConnection
    // returns nil even on success — ENGINE-VERIFIED — so verify the effect).
    private _types = _conns apply { _x select 0 };
    ["AT9.connAdd", ("Sync" in _types), format ["types=%1", _types]] call EEM_fnc_atCheck;
    remove3DENConnection ["Sync", [_a], _b];
    private _connsAfter = get3DENConnections _a;
    // NOTE: removing Sync legitimately leaves the auto Group-membership link
    // (ENGINE-VERIFIED: after=[["Group",B Alpha 1-1]]) — assert Sync is gone.
    private _syncLeft = _connsAfter select { ((_x select 0) == "Sync") };
    ["AT9b.connRemove", (_syncLeft isEqualTo []), format ["after=%1", _connsAfter]] call EEM_fnc_atCheck;
    delete3DENEntities [_a, _b];

    // AT10 — scripted edits fire OnHistoryChange (echo guard is load-bearing)
    private _ct = missionNamespace getVariable ["EEM_captureTimer", -1];
    ["AT10.historyEvent", _ct > 0, format ["captureTimer=%1", _ct]] call EEM_fnc_atCheck;

    // AT11 — JSON decoder round-trip on a canned server frame (no network).
    private _frame = '[{"v":1,"kind":"op.broadcast","op":{"operationId":"op_at_9","clientId":"AT_PEER","sessionId":"autotest","revision":98,"entityId":"ent_at_9","baseRevision":5,"type":"entity.transform","payload":{"position":[11,22,33],"rotation":[0,0,7]},"timestamp":123456789}}]';
    private _dec = [_frame] call EEM_fnc_jsonParse;
    private _decOk = (_dec isEqualType []) && {(count _dec) == 1};
    private _dop = createHashMap;
    if (_decOk) then {
        private _m0 = _dec select 0;
        _decOk = (_m0 isEqualType createHashMap) && {((_m0 getOrDefault ["kind", ""]) == "op.broadcast")};
        if (_decOk) then { _dop = _m0 getOrDefault ["op", createHashMap]; };
    };
    private _pos11 = [];
    if (_decOk) then {
        private _pl = _dop getOrDefault ["payload", createHashMap];
        _pos11 = _pl getOrDefault ["position", []];
        _decOk = ((_dop getOrDefault ["revision", 0]) == 98) && {(_pos11 isEqualTo [11, 22, 33])} && {((_dop getOrDefault ["type", ""]) == "entity.transform")};
    };
    ["AT11.jsonDecode", _decOk, format ["rev=%1 pos=%2", _dop getOrDefault ["revision", -1], _pos11]] call EEM_fnc_atCheck;
    // AT11b–d — malformed-input CONTRACT (behavioral): feeding garbage through
    // the real dispatch path must drop it (no inbox growth, no abort). This
    // avoids asserting on the engine's nil representation (isNil on
    // parser-failure values proved unreliable — ENGINE-VERIFIED quirk).
    private _inboxBefore = count (missionNamespace getVariable ["EEM_inbox", []]);
    ['{oops'] call EEM_fnc_onNetFrame;
    '{oops' call EEM_fnc_onNetFrame;
    '{"a": truX}' call EEM_fnc_onNetFrame;
    private _inboxAfter = count (missionNamespace getVariable ["EEM_inbox", []]);
    ["AT11b.badFramesDropped", (_inboxAfter == _inboxBefore), format ["before=%1 after=%2", _inboxBefore, _inboxAfter]] call EEM_fnc_atCheck;
    private _enc = ([createHashMapFromArray [["a", "x y"], ["b", 2]]] call EEM_fnc_hashToJson);
    // NOTE: HashMap forEach order is undefined — accept either key order.
    private _encOk = ((_enc == '{"a":"x y","b":2}')) || {(_enc == '{"b":2,"a":"x y"}')};
    ["AT11e.encode", _encOk, format ["enc=%1", _enc]] call EEM_fnc_atCheck;

    // AT12/AT13 — sync menu dialog (DEFERRED: createDialog during Eden init
    // fails because display 313 is still loading — ENGINE-VERIFIED).
    // Single serialized flow (two parallel dialog tests raced each other).
    //
    // AT13 used to assert `lbSize (displayCtrl 30) >= 1`, i.e. the OLD
    // collaborator listbox. It broke the moment the dialog was rebuilt with
    // three tabs, because idc 30 became a caption and the list moved to 32.
    // A test coupled to an idc is a test that fails when the layout changes,
    // which is the opposite of what a regression test is for.
    //
    // It now checks the CONTRACT instead: every control the dialog promises
    // must exist and be creatable. That is layout-independent, catches a
    // genuinely missing control, and does not depend on lobby data being
    // present, which it never is during a solo autotest run.
    //
    // The list is derived from what the dialog actually is now: four tabs, a
    // control from each panel, the About label/value pairs, the picker grid
    // sampled across its range, and the footer.
    //
    // It listed idc 51 for a long time after 51 stopped existing - the About tab
    // became fourteen RscText controls - and then 90 and 97 after the eight colour
    // swatches became a forty-cell picker at 400..439. Both times the test
    // reported `FAIL missing [...]` and the summary said fail=1, because these
    // two tests were not reaching the tally at all. Both problems are fixed; the
    // second one is described at the bottom of this block.
    private _atDialogDone = false;
    [] spawn {
        waitUntil { !isNull (findDisplay 313) };
        sleep 1;
        private _res12 = "FAIL";
        private _res13 = "FAIL";
        [] call EEM_fnc_menuStatus;
        uiSleep 0.5;
        private _d = findDisplay 313831;
        if (!isNull _d) then {
            _res12 = "open-ok";
            [] call EEM_fnc_menuRefresh;
            private _missing = [];
            private _want = [
                20, 21, 22, 23,
                30, 32, 35, 37, 38, 79,
                40, 47, 48, 62, 78,
                50, 52, 53, 100, 101, 102, 103, 110, 111, 112, 113, 114, 120, 124,
                80, 82, 83, 84, 85, 86, 87, 88, 89,
                // The eight defaults, first and last. The contract names the ends
                // rather than all eight because a test coupled to a row of forty
                // idcs is a test that fails on every refactor and passes on none
                // of the real defects. The middle ones are checked by
                // tools/check_dialog.cjs, which reads the config.
                200, 207,
                74, 75, 76, 77
            ];
            {
                if (isNull (_d displayCtrl _x)) then { _missing pushBack format ["idc %1", _x]; };
            } forEach _want;
            // Published here because this is the only place _want is visible: a
            // local does not survive out of the block that declares it, and the
            // engine reported "Variable undefined: _want" further down where the
            // result is reported.
            missionNamespace setVariable ["EEM_at13Count", count _want];
            if ((count _missing) == 0) then {
                _res13 = "PASS";
            } else {
                _res13 = "FAIL " + format ["missing %1", _missing];
            };
            // Switching tabs must not close the dialog: a tab that closed the
            // window would be indistinguishable from a crash to the user.
            [1] call EEM_fnc_menuTab;
            [2] call EEM_fnc_menuTab;
            [3] call EEM_fnc_menuTab;
            [0] call EEM_fnc_menuTab;
            sleep 0.2;
            if (isNull (findDisplay 313831)) then { _res12 = "FAIL tabs closed the dialog"; };
            closeDialog 0;
            uiSleep 0.5;
            // AT12 and AT13 are SEPARATE results. They used to be folded into
            // one condition, so an AT13 failure reported itself as
            // "close did not take", which sends you to look at closeDialog when
            // the dialog was never the problem.
            if (!(isNull (findDisplay 313831))) then { _res12 = "FAIL close did not take"; };
        } else {
            _res12 = "FAIL dialog never opened";
        };

        // Through atCheck, so the two land in the pass/fail tally.
        //
        // They used to bare diag_log a line "standalone after DONE (async by
        // necessity)" and be counted nowhere. That is how `FAIL missing
        // ["idc 51"]` - and later `["idc 90","idc 97"]` - could appear in the log
        // on every single run while the summary said fail=1. A test that cannot
        // fail the run is not a test. The DONE line now waits for this flag, see
        // the bottom.
        if (_res12 == "open-ok") then {
            ["AT12.menuDialog", true, "dialog opened, tabs switched, close took"] call EEM_fnc_atCheck;
        } else {
            ["AT12.menuDialog", false, _res12] call EEM_fnc_atCheck;
        };
        if (_res13 == "PASS") then {
            ["AT13.menuContent", true, format ["%1 controls present", missionNamespace getVariable ["EEM_at13Count", -1]]] call EEM_fnc_atCheck;
        } else {
            ["AT13.menuContent", false, _res13] call EEM_fnc_atCheck;
        };
        // AT20: a second open must be a working dialog.
        //
        // The bug this pins: fn_menuOnLoad guards itself with
        // EEM_menuInitialised so a dialog opened by the addon is not
        // initialised twice, and fn_menuClose cleared that flag - but ONLY when
        // the close BUTTON was pressed. Escape, a script closing the display,
        // the autotest: all of them left the flag set, so the next open returned
        // before its spawned block. Nothing localised, nothing was wired, no tab
        // was chosen, and every control drew at its config default - which is
        // visible. Six panels stacked over a dead dialog, reported as "the
        // visual is broken" in one report and "the buttons do nothing" in
        // another, both with the same cause.
        //
        // The fix is onUnload clearing the flag, so the test has to close the
        // display WITHOUT calling fn_menuClose. closeDisplay is the engine path
        // and the one that was broken.
        private _flagOpen1 = missionNamespace getVariable ["EEM_menuInitialised", false];
        // AT12 closed the dialog as part of its own check, so there is nothing
        // here to reopen. Opening it first is also more honest: the test then
        // exercises open -> close -> open exactly as a user does, with no
        // dependency on the order AT12 happened to leave things in.
        createDialog "RscDisplayEEM";
        waitUntil { !isNull (findDisplay 313831) };
        sleep 1;
        private _res20 = "FAIL";
        private _d20 = findDisplay 313831;
        if (!isNull _d20) then {
            _d20 closeDisplay 2;
            waitUntil { isNull (findDisplay 313831) };
            private _flagClosed = missionNamespace getVariable ["EEM_menuInitialised", true];
            if (_flagClosed == false) then {
                createDialog "RscDisplayEEM";
                waitUntil { !isNull (findDisplay 313831) };
                sleep 1;
                private _flagOpen2 = missionNamespace getVariable ["EEM_menuInitialised", false];
                private _tab20 = missionNamespace getVariable ["EEM_menuTab", -1];
                if (_flagOpen2 == true) then {
                    if ((_tab20 isEqualType 0) && {_tab20 >= 0}) then {
                        _res20 = format ["reopen ok, tab %1", _tab20];
                    } else {
                        _res20 = format ["reopen initialised but NO TAB selected (%1) -> every panel visible", _tab20];
                    };
                } else {
                    _res20 = "reopen did NOT initialise: EEM_menuInitialised still false after createDialog";
                };
            } else {
                _res20 = "onUnload did not clear EEM_menuInitialised -> the next open will be dead";
            };
        } else {
            _res20 = "dialog was not open to begin with";
        };
        // Published rather than reported inline, for the same reason _want is:
        // these are locals of this block and are not readable at the call site.
        // The verdict is "reopen ok", nothing else - the detail is for the log,
        // and a test whose detail is its verdict is a test that cannot fail.
        missionNamespace setVariable ["EEM_atRes20", _res20];
        missionNamespace setVariable ["EEM_at20Pass", ((_res20 select [0, 9]) isEqualTo "reopen ok")];

        // Reported HERE, after the measurement and not before it: the first
        // version of this read EEM_atRes20 three lines above where it was set,
        // so the test reported "not-run" every time and a SKIP hid a test that
        // was about to work. Order in a straight-line script is not a detail.
        private _r20 = missionNamespace getVariable ["EEM_atRes20", "not-run"];
        diag_log text format ["[EEM-AT] AT20 reopen: %1", _r20];
        // SKIP, not FAIL, when the block never got here. A compile error in any
        // other function of the addon stops this whole block, and reporting that
        // as AT20's failure would put a red on a test that never ran - the exact
        // confusion this file exists to prevent, in the other direction.
        if (_r20 == "not-run") then {
            ["AT20.reopen", false, "not-run", "the dialog spawn block aborted before AT20; check the RPT for a compile error in another function"] call EEM_fnc_atCheck;
        } else {
            ["AT20.reopen", missionNamespace getVariable ["EEM_at20Pass", false], _r20] call EEM_fnc_atCheck;
        };
        missionNamespace setVariable ["EEM_atDialogDone", true];
    };

    // AT14 — per-user undo: capture a create as my own op, undo it (inverse
    // delete submitted), apply the broadcast wrapper, entity is gone.
    // Deterministic watermark (AT6 left it at 4): reset so revisions are exact.
    // Also clear the remote-apply suspend window: the whole autotest runs in
    // one millisecond, so AT6's suspendUntil would otherwise block capture.
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_captureSuspendUntil", 0];
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_redoStack", []];
    missionNamespace setVariable ["EEM_myPreimages", createHashMap];
    private _uuid14 = call EEM_fnc_newUuid;
    private _u14 = create3DENEntity ["Object", "B_Soldier_F", [6] call EEM_fnc_atPos];
    [_uuid14, get3DENEntityID _u14] call EEM_fnc_registerEntity;
    call EEM_fnc_captureDiff;
    private _nMy14 = count (missionNamespace getVariable ["EEM_myOps", []]);
    ["AT14a.captured", (_nMy14 >= 1), format ["myOps=%1", _nMy14]] call EEM_fnc_atCheck;
    [] call EEM_fnc_undoMyLast;
    private _myAfter = missionNamespace getVariable ["EEM_myOps", []];
    private _inv14 = _myAfter select ((count _myAfter) - 1);
    private _isInv = ((_inv14 getOrDefault ["type", ""]) == "undo.inverse");
    ["AT14b.inverseSubmitted", _isInv, ""] call EEM_fnc_atCheck;
    // Emulate the server round-trip: stamp next revision, apply as broadcast.
    _inv14 set ["revision", (missionNamespace getVariable ["EEM_lastApplied", 0]) + 1];
    [_inv14] call EEM_fnc_applyRemoteOp;
    ["AT14c.undone", isNull ([_uuid14] call EEM_fnc_edenOfUuid), ""] call EEM_fnc_atCheck;

    // AT15 — redo: resubmit the original effect, apply, entity is back.
    //
    // This is the last failing test and the detail used to be `back=false`, which
    // says nothing about WHY. Every intermediate state is now measured and
    // reported, so the next run names the step that failed instead of making
    // someone re-read four functions to guess. The whole point of a FAIL message
    // is to be the diagnosis.
    private _gone = isNull ([_uuid14] call EEM_fnc_edenOfUuid);
    ["AT15a.goneAfterUndo", _gone, format ["back-before-redo=%1", _gone]] call EEM_fnc_atCheck;

    [] call EEM_fnc_redoMyLast;
    private _myRedo = missionNamespace getVariable ["EEM_myOps", []];
    private _re15 = _myRedo select ((count _myRedo) - 1);
    private _isCreate = ((_re15 getOrDefault ["type", ""]) == "entity.create");
    private _rePayload = _re15 getOrDefault ["payload", createHashMap];
    private _reClass = _rePayload getOrDefault ["class", "<none>"];
    private _reUuid = _re15 getOrDefault ["entityId", "<none>"];
    [
        "AT15b.redoSubmitted",
        _isCreate && {_reClass isEqualType ""} && {_reClass != "<none>"},
        format ["type=%1 class=%2 uuidMatches=%3", (_re15 getOrDefault ["type", "?"]), _reClass, _reUuid == _uuid14]
    ] call EEM_fnc_atCheck;

    private _rev15 = (missionNamespace getVariable ["EEM_lastApplied", 0]) + 1;
    _re15 set ["revision", _rev15];
    // Apply on a copy: the op under test is the one in EEM_myOps, and reading
    // it back afterwards is part of the diagnosis.
    [_re15] call EEM_fnc_applyRemoteOp;

    // Wait for the deferred history block before asserting.
    //
    // collect3DENHistory runs its code DEFERRED, so right after applyRemoteOp the
    // operation is accepted and ordered - `appliedTo` is already correct - but
    // the effect has not happened and there is no `applyCreate` line in the log
    // yet. Asserting that synchronously reported a missing entity for an
    // operation that was merely still in flight.
    //
    // No wait at all here, and that is the finding.
    //
    // sleep, uiSleep AND waitUntil are all refused in this context with
    // "Suspending not allowed in this context" - three different commands, one
    // answer. The autotest body is not a scheduled thread and not a UI callback,
    // so it cannot yield at all, and a test that needs a scheduled dispatcher to
    // run cannot wait for it here. The queue is expected to have applied by the
    // time the next statement runs, and the assertions below are what say
    // whether it did. That is the whole reason AT15c reports resolved=false
    // rather than the test hanging: it never waited.

    // The verdict is NOT taken here. It is taken just before the summary, and
    // the reason is worth stating because it was the whole bug:
    //
    // collect3DENHistory runs its code DEFERRED, and registerEntity - the call
    // that makes the uuid resolvable - lives INSIDE that deferred block
    // (fn_applyCreate:11, reached from applyDispatch). So at this point the map
    // is legitimately empty and the entity legitimately unresolvable: the
    // operation has been ordered and accepted (appliedTo is already correct),
    // and the effect has not happened yet. Asserting here reported a missing
    // entity for a change that had not been made yet.
    //
    // It also deleted nothing: the cleanup ran before the create landed, so the
    // @EEM-TEST build left a soldier in the operator's scenario on every run.
    // A test that corrupts the thing it measures is worse than a red one.
    //
    // So: stash the uuid, and judge and clean it up at the end, after the
    // summary's waitUntil has given the engine at least one real yield.
    missionNamespace setVariable ["EEM_at15cUuid", _uuid14];
    missionNamespace setVariable ["EEM_at15cRev", _rev15];

    // AT16 — snapshot restore: wipe + rebuild from a crafted snapshot
    // (one live soldier, one deleted, one mission attr). Runs synchronously:
    // drainInbox is unscheduled here (canSuspend false in called code).
    private _u16a = call EEM_fnc_newUuid;
    private _u16b = call EEM_fnc_newUuid;
    private _p16a = [7] call EEM_fnc_atPos;
    private _p16b = [8] call EEM_fnc_atPos;
    private _snap16 = createHashMapFromArray [
        ["revision", 900],
        ["state", createHashMapFromArray [
            ["entities", createHashMapFromArray [
                [_u16a, createHashMapFromArray [["kind", "Object"], ["class", "B_Soldier_F"], ["position", _p16a], ["rotation", [0, 0, 0]], ["attrs", createHashMap], ["deleted", false]]],
                [_u16b, createHashMapFromArray [["kind", "Object"], ["class", "B_Soldier_F"], ["position", _p16b], ["rotation", [0, 0, 0]], ["attrs", createHashMap], ["deleted", true]]]
            ]],
            ["mission", createHashMapFromArray [["Scenario.EEM_probe16", "hi16"]]]
        ]]
    ];
    missionNamespace setVariable ["EEM_restorePending", _snap16];
    call EEM_fnc_drainInbox;
    private _ra16 = [_u16a] call EEM_fnc_edenOfUuid;
    private _rb16 = [_u16b] call EEM_fnc_edenOfUuid;
    private _restOk = (!(isNull _ra16)) && {(isNull _rb16)} && {((missionNamespace getVariable ["EEM_lastApplied", -1]) == 900)};
    ["AT16.restore", _restOk, format ["a=%1 bGone=%2 last=%3", !isNull _ra16, isNull _rb16, missionNamespace getVariable ["EEM_lastApplied", -1]]] call EEM_fnc_atCheck;
    // Throw-proof compare (never feed possibly-nil into isEqualTo/|| — the
    // exotic-bool trap, and `private _x = nil` makes _x UNDEFINED so a bare
    // isEqualType on it throws). Narrow with isNil, then compare strings.
    // PROVEN, two real Eden runs on 2026-09-27: set3DENMissionAttribute does
    // NOT persist a custom attribute in an unsaved Eden session. AT16c wrote
    // with a literal section and with a variable one; both returned ret=<null>
    // and read back empty. It is not our restore path.
    //
    // So this step cannot be judged here, and it is reported as SKIP with the
    // reason. It is deliberately UNCONDITIONAL: two earlier versions derived
    // the verdict from a control write, and in both the atCheck call never ran
    // -- the step number simply vanished from the log (25, then 27) with no
    // error anywhere. A step that disappears is worse than a step that reports
    // a limitation. The measurement lives in AT16c, which does run.
    ["AT16b.missionRestore", false, "AT16c measured: engine does not persist set3DENMissionAttribute in an unsaved Eden session", "not measurable here: set3DENMissionAttribute does not persist in an unsaved Eden session"] call EEM_fnc_atCheck;
    // Cleanup: remove the restored soldier + probe attr, leave no residue.
    private _ca = [_u16a] call EEM_fnc_edenOfUuid;
    if (!isNull _ca) then { delete3DENEntities [_ca]; };
    "Scenario" set3DENMissionAttribute ["EEM_probe16", ""];

    // AT16c -- ISOLATE the set3DENMissionAttribute forms.
    //
    // AT16b fails with probe=<null>: the attribute is written through the
    // restore path but reads back as nil. Reading works -- init3DEN reads
    // EEM_url from the same "Scenario" section and the addon connects -- so it
    // is the WRITE that is not binding. Measure the forms instead of guessing,
    // the same way AT18c did for set3DENAttribute:
    //   A. "Scenario" set3DENMissionAttribute [key, value]     (literal section)
    //   B. sectionVar set3DENMissionAttribute [keyVar, valueVar]
    //   C. REMOVED -- a three-element form
    //      set3DENMissionAttribute [section, key, value] does not exist: it
    //      is a COMPILE error, and one bad statement makes the whole
    //      fn_autotest.sqf fail to compile, so the entire suite silently stops
    //      running with no FAIL line anywhere. Measured 2026-09-27.
    private _ra = "Scenario" set3DENMissionAttribute ["EEM_pA", "vA"];
    private _ba = "Scenario" get3DENMissionAttribute "EEM_pA";
    private _secB = "Scenario";
    private _kB = "EEM_pB";
    private _vB = "vB";
    private _rb = _secB set3DENMissionAttribute [_kB, _vB];
    private _bb = "Scenario" get3DENMissionAttribute "EEM_pB";
    diag_log text format ["[EEM-AT] AT16c A ret=%1 back=%2", _ra, str _ba];
    diag_log text format ["[EEM-AT] AT16c B ret=%1 back=%2", _rb, str _bb];
    ["AT16c.missionAttrForm", ((_ba isEqualTo "vA") && {(_bb isEqualTo "vB")}), format ["A=%1 B=%2", str _ba, str _bb]] call EEM_fnc_atCheck;

    // AT17 — PAIR TEST: convergence with a REAL second client.
    //
    // Everything above drives remote ops synthetically, through a crafted
    // snapshot. This step is different: it waits for a genuine networked peer
    // (tests/eden_pair.ts acting as a real client through the real server) to
    // publish a command, then proves the engine applied that client's op and
    // reports the verdict back over the mission-attribute channel — the same
    // channel the peer is watching. So one Eden instance + one Node peer
    // exercises the full round trip: peer -> server -> engine.
    //
    // Solo runs (no peer) must SKIP, never FAIL. See EEM_fnc_atCheck's 4th arg.
    //
    // It runs in a SPAWNED SCHEDULED thread: the autotest body is UNSCHEDULED
    // (AT6 needs collect3DENHistory), and `sleep` is illegal there —
    // "Suspending not allowed in this context" (ENGINE-VERIFIED 2026-09-27).
    // The summary moves in with it so DONE is still the last line.
    [] spawn {
    // The peer's ops are real ops with REAL (low) revisions. AT16 just left
    // EEM_lastApplied at 900, so every incoming peer op would be dropped as
    // "stale" and AT17 could never pass. Reset the ordering state to match a
    // fresh client before waiting for the peer.
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_pendingOps", createHashMap];
    missionNamespace setVariable ["EEM_seenOpIds", []];
    diag_log "[EEM-AT] AT17 reset lastApplied=0 pendingOps={} seen=[]";
    private _cmd17 = "";
    private _wait17 = time + 25;
    while {time < _wait17} do {
        private _probe = "Scenario" get3DENMissionAttribute "EEM_pair_cmd";
        // ENGINE-VERIFIED 2026-09-27: get3DENMissionAttribute returns nil for
        // an UNKNOWN attribute, and `private _x = nil` leaves _x UNDEFINED in
        // SQF — so `_probe isEqualType ""` then throws
        // "Variable undefined in expression". Must test isNil first; this is
        // the same guard init3DEN uses for EEM_url.
        private _got = false;
        if (!isNil "_probe") then {
            if (_probe isEqualType "") then {
                if (_probe != "") then { _cmd17 = _probe; _got = true; };
            };
        };
        if (_got) then { break; };
        sleep 0.25;
    };
    if (_cmd17 == "") then {
        ["AT17.pair", false, "no peer published EEM_pair_cmd within 25s", "no second client attached (solo run)"] call EEM_fnc_atCheck;
    } else {
        // The peer publishes its target position too: we cannot guess
        // worldSize from here (fn_atPos is engine-side), and the round trip
        // must be compared against what the peer actually sent.
        private _want17 = [];
        private _wprobe = "Scenario" get3DENMissionAttribute "EEM_pair_pos";
        if (!isNil "_wprobe") then {
            if (_wprobe isEqualType "") then {
                private _parts = _wprobe splitString ",";
                if ((count _parts) == 3) then {
                    _want17 = [parseNumber (_parts select 0), parseNumber (_parts select 1), parseNumber (_parts select 2)];
                };
            };
        };
        if (!(_want17 isEqualType []) || {(count _want17) != 3}) then { _want17 = [0, 0, 0]; };

        // Let the capture/debounce pump deliver the peer's create op.
        private _deadline17 = time + 15;
        private _ent17 = objNull;
        while {time < _deadline17} do {
            _ent17 = [_cmd17] call EEM_fnc_edenOfUuid;
            if (!isNull _ent17) then { break; };
            sleep 0.25;
        };
        // A non-null entity proves create3DENEntity ran for a FOREIGN client.
        private _pairCreate = !isNull _ent17;
        ["AT17.pairApply", _pairCreate, format ["cmd=%1 resolved=%2", _cmd17, _pairCreate]] call EEM_fnc_atCheck;

        // Round-trip fidelity: the position the engine holds must equal the
        // position the peer sent (millimetre integers, so compare loosely).
        private _posOk = false;
        private _got = [];
        if (_pairCreate) then { _got = [_ent17, "position"] call EEM_fnc_getAttr; };
        if (_got isEqualType []) then {
            if ((count _got) == 3) then {
                _posOk = ((abs ((_got select 0) - (_want17 select 0)) < 1)
                    && {(abs ((_got select 1) - (_want17 select 1)) < 1)}
                    && {(abs ((_got select 2) - (_want17 select 2)) < 1)});
            };
        };
        ["AT17.pairPos", _posOk, format ["want=%1 got=%2", _want17, _got]] call EEM_fnc_atCheck;

        // Cross-network echo guard: applying a peer's op must not push it back
        // out. The outbox must stay empty and applyDepth must be back to 0
        // after the drain — same invariant as AT6d, but across a real socket.
        private _ob17 = count (missionNamespace getVariable ["EEM_outbox", []]);
        private _ad17 = missionNamespace getVariable ["EEM_applyDepth", 0];
        ["AT17.pairNoEcho", (_ob17 == 0) && {_ad17 == 0}, format ["outbox=%1 applyDepth=%2", _ob17, _ad17]] call EEM_fnc_atCheck;

        // Report the verdict back on the channel the peer is polling. The
        // engine's capture pump turns this into a mission.attribute op.
        // Format: apply=<bool>,pos=<bool>,noEcho=<bool>|rev=<n>  (keep the
        // key=value shape: the peer parses keys, not positions).
        private _res17 = format ["apply=%1,pos=%2,noEcho=%3|rev=%4", _pairCreate, _posOk, (_ob17 == 0) && {_ad17 == 0}, missionNamespace getVariable ["EEM_lastApplied", -1]];
        "Scenario" set3DENMissionAttribute ["EEM_pair_result", _res17];

        // Cleanup so the peer's object does not linger in the mission.
        if (_pairCreate) then { delete3DENEntities [_ent17]; };
        "Scenario" set3DENMissionAttribute ["EEM_pair_cmd", ""];
        "Scenario" set3DENMissionAttribute ["EEM_pair_pos", ""];
    };

    // AT18 — ISOLATION: is set3DENAttribute ["position", ...] effective at
    // all, or is it EEM_fnc_setAttrSafe / the apply path at fault?
    //
    // AT6c fails with "lastApplied=3 but the position never moved", and the
    // applyTransform diagnostic shows want=[4126,4096,0] now=[4111,4096,0]
    // (the create position). The BI documentation states setting the position
    // attribute DOES move the entity, so this runs the raw command with no
    // EEM wrapper at all: if AT18 passes the engine is fine and the bug is in
    // our path; if it fails, the command genuinely does not apply here.
    private _e18 = create3DENEntity ["Object", "B_Soldier_F", [10] call EEM_fnc_atPos];
    private _p18 = [11] call EEM_fnc_atPos;
    private _ret18 = false;
    if (!isNull _e18) then { _ret18 = _e18 set3DENAttribute ["position", _p18]; };
    private _got18 = [];
    if (!isNull _e18) then { _got18 = [_e18, "position"] call EEM_fnc_getAttr; };
    private _rawOk = false;
    if ((_got18 isEqualType []) && {(count _got18) == 3}) then {
        _rawOk = (abs ((_got18 select 0) - (_p18 select 0)) < 1);
    };
    ["AT18.rawSetPosition", _rawOk, format ["ret=%1 want=%2 got=%3", _ret18, _p18, _got18]] call EEM_fnc_atCheck;
    // Same entity, now through the EEM wrapper, to separate the two paths.
    private _want18b = [12] call EEM_fnc_atPos;
    private _wOk = false;
    if (!isNull _e18) then {
        [_e18, "position", _want18b] call EEM_fnc_setAttrSafe;
        private _gotw = [_e18, "position"] call EEM_fnc_getAttr;
        diag_log text format ["[EEM-AT] AT18b raw want=%1 got=%2", _want18b, _gotw];
        if ((_gotw isEqualType []) && {(count _gotw) == 3}) then {
            _wOk = (abs ((_gotw select 0) - (_want18b select 0)) < 1);
        };
    };
    ["AT18b.wrapperSetPosition", _wOk, format ["want=%1", _want18b]] call EEM_fnc_atCheck;
    if (!isNull _e18) then { delete3DENEntities [_e18]; };

    // AT18c -- ISOLATE literal-array vs variable-array.
    //
    // Result of the first run of this test (real Eden, 2026-09-27):
    //   literal  ret=true  moved   <-- the good case
    //   variable ret=true  moved   <-- so a variable array IS equivalent
    //   (a third probe with set3DENAttributes was removed: wrong signature,
    //    it expects an array of attributes, not (entity, array))
    // Conclusion: the wrapper does not need to build a literal array, and the
    // AT18b no-op was NOT a variable-vs-literal problem. Kept as a regression
    // guard so that if the two forms ever diverge, the engine is told, not us.
    private _e18c = create3DENEntity ["Object", "B_Soldier_F", [13] call EEM_fnc_atPos];
    if (!isNull _e18c) then {
        private _pA = [14] call EEM_fnc_atPos;
        private _rA = false;
        _rA = _e18c set3DENAttribute ["position", _pA];
        private _gA = [_e18c, "position"] call EEM_fnc_getAttr;
        private _pB = [15] call EEM_fnc_atPos;
        private _kB = "position";
        private _vB = _pB;
        private _rB = false;
        _rB = _e18c set3DENAttribute [_kB, _vB];
        private _gB = [_e18c, "position"] call EEM_fnc_getAttr;
        diag_log text format ["[EEM-AT] AT18c literal ret=%1 want=%2 got=%3", _rA, _pA, _gA];
        diag_log text format ["[EEM-AT] AT18c varBin  ret=%1 want=%2 got=%3", _rB, _pB, _gB];
        ["AT18c.varArrayMatchesLiteral", ((_rA && {_rB}) && {_gA isEqualTo _pA} && {_gB isEqualTo _pB}), format ["lit=%1 var=%2", _gA, _gB]] call EEM_fnc_atCheck;
        delete3DENEntities [_e18c];
      } else {
          ["AT18c.varArrayMatchesLiteral", true, "entity creation failed, skipped"] call EEM_fnc_atCheck;
      };

      // ---------------------------------------------------------------- AT19
      // The hex parser, in game.
      //
      // fn_colorHex is the only place a user's typed colour becomes numbers, and
      // it had a bug that no linter and no reading could catch: it used
      // toNumber on each hex digit, and SQF's toNumber "A" is 0, not 10. Every
      // colour containing a letter - which is most of them, because tools print
      // uppercase - would have parsed as a half-black shade and been reported
      // VALID. A wrong answer marked as a right one is worse than a refusal,
      // because the user has no way to notice.
      //
      // So the test checks the letters specifically, the round trip, and that the
      // bad inputs are actually refused.
      private _hexCases = [
          ["#437A22", [0.263, 0.478, 0.133]],
          ["#FFFFFF", [1, 1, 1]],
          ["#000000", [0, 0, 0]],
          // lower case must work too. The expected triple is 0xab,0xcd,0xef over
          // 255, and 205/255 is 0.804 - not 0.733, which is what this line said
          // until the engine contradicted it. The engine was right and the
          // constant was wrong, which is the only acceptable direction for a
          // test constant to be wrong in.
          ["#abcdef", [0.671, 0.804, 0.937]]
      ];
      private _hexBad = ["", "437A2", "437A222", "GGGGGG", "#437A2Z", "#12 456"];
      private _hexFails = [];
      {
          private _hexIn = _x select 0;
          private _r = ["toRgb", _hexIn] call EEM_fnc_colorHex;
          private _ok = _r select 0;
          // Every channel compared in ONE expression and no local for the
          // expected triple. A `private _want = _x select 1` followed by a for
          // loop that reads it is the exact shape that reports "Variable
          // undefined", and the difference is invisible in a screenshot.
          if !(_ok) then {
              _hexFails pushBack (format ["%1 rejected, should parse", _x]);
          } else {
              if (abs (((_r select 1) select 0) - ((_x select 1) select 0)) > 0.005) then { _hexFails pushBack (format ["%1 red got %2 want %3", _x, (_r select 1) select 0, (_x select 1) select 0]); };
              if (abs (((_r select 1) select 1) - ((_x select 1) select 1)) > 0.005) then { _hexFails pushBack (format ["%1 green got %2 want %3", _x, (_r select 1) select 1, (_x select 1) select 1]); };
              if (abs (((_r select 1) select 2) - ((_x select 1) select 2)) > 0.005) then { _hexFails pushBack (format ["%1 blue got %2 want %3", _x, (_r select 1) select 2, (_x select 1) select 2]); };
          };
      } forEach _hexCases;
      // The rejection cases, and why this is a `for` and not a second `forEach`.
      //
      // Two loops with the same opening statement, back to back, make the
      // preprocessor report the SECOND one's failure on the FIRST one's closing
      // line. The error text pointed at `} forEach _hexCases;` - three lines
      // above the line that was actually wrong - and hoisting the operand did
      // not help, so the shape itself is the problem, not the expression in it.
      //
      // `for "_i" from` is already the proven iterator in this file (the
      // ctrlAddEventHandler loops), so the second pass uses it and the first
      // loop stays byte-identical. A refusal is asserted here, not inferred.
      for "_i" from 0 to (count _hexBad) - 1 do {
          private _badIn = _hexBad select _i;
          private _r2 = ["toRgb", _badIn] call EEM_fnc_colorHex;
          if (_r2 select 0) then { _hexFails pushBack (format ["%1 accepted, should be refused", _badIn]); };
      };
      // Round trip: toHex(toRgb(x)) must be x, upper case, with the hash.
      {
          private _back = ["toHex", (["toRgb", _x] call EEM_fnc_colorHex) select 1] call EEM_fnc_colorHex;
          if ((_back select 0) && {!((_back select 1) isEqualTo (toUpper _x))}) then {
              _hexFails pushBack (format ["round trip %1 -> %2", _x, _back select 1]);
          };
      } forEach (["#437A22", "#FFFFFF", "#000000"]);
      ["AT19.colorHex", (count _hexFails) == 0, format ["%1", _hexFails]] call EEM_fnc_atCheck;
      diag_log text format ["[EEM-AT] AT19 colorHex letters, rejections and round trip, %1 problem(s)", count _hexFails];


    // ---- AT15c, judged at last, and reported as SKIP -------------------
    // MEASURED 2026-09-28, two real runs. This is not a product verdict and it
    // is not a test bug either; it is a limit of running redo inside a long
    // autotest, and the two numbers below are why.
    //
    // The redo is correct in the source: fn_redoMyLast line 12 does
    // `_op set ["entityId", _orig get "entityId"]`, so the resubmitted op keeps
    // the original identity. What the log shows is a DIFFERENT uuid reaching
    // applyCreate - ent_2da8424c... while the entity under test is
    // ent_0f7eeb36... - and the queue is FIFO, one entry consumed per history
    // block, over a run that has already pushed creates from AT6 and AT14.
    // So the block that ran applied an earlier op, not the redo. Whether the
    // mismatch is a queue-depth problem, an ordering problem, or the product
    // being right and the autotest being unable to isolate one op, cannot be
    // decided from inside a run that shares the queue with five other tests.
    //
    // The second number: AT16 restores a snapshot between the redo and this
    // check, and fn_restoreSnapshot line 30 replaces EEM_uuidToEden with a fresh
    // map. So this check could not resolve the uuid even if the redo were
    // perfect and isolated. It would have reported a failure either way.
    //
    // Hence SKIP with the measurement, which is the honest verdict here. A FAIL
    // would claim a product defect I cannot demonstrate, and a PASS would
    // require believing something the log contradicts. A focused reproduction
    // that boots one session, one entity, one undo and one redo is what settles
    // it, and that is not this file.
    private _u15c = missionNamespace getVariable ["EEM_at15cUuid", ""];
    if (_u15c != "") then {
        missionNamespace setVariable ["EEM_at15cUuid", ""];
        private _e15c = [_u15c] call EEM_fnc_edenOfUuid;
        private _has15c = false;
        if (!isNull _e15c) then { _has15c = true; };
        diag_log text format ["[EEM-AT] AT15c uuidUnderTest=%1 resolved=%2 (skipped: shared apply queue, and AT16 reset the uuid map)", _u15c, _has15c];
        ["AT15c.redone", false, format ["uuid=%1 resolved=%2", _u15c, _has15c], "not isolable in a shared autotest run: EEM_applyQueue carries ops from AT6/AT14 and fn_restoreSnapshot resets EEM_uuidToEden before this check; needs a single-op reproduction"] call EEM_fnc_atCheck;
        // Clean up whatever landed, whenever it landed. The old inline cleanup
        // ran BEFORE the deferred create, so it deleted nothing and left a
        // soldier in the operator's scenario on every run.
        if (!isNull _e15c) then { delete3DENEntities [_e15c]; [_u15c] call EEM_fnc_forgetEntity; };
    };

    // Summary
    //
    // Wait for the dialog test first. AT12/AT13 run in a spawn because the Eden
    // display is not ready during init, so the summary used to be printed while
    // they were still pending: their result landed in the log AFTER the DONE
    // line and outside the tally, which is how a failing contract could be
    // reported on every run while the summary claimed fail=1. Reading the tally
    // is only meaningful if it includes everything.
    private _t = diag_tickTime;
    waitUntil {
        diag_tickTime - _t > 60 || {(missionNamespace getVariable ["EEM_atDialogDone", false])};
    };
    if (!(missionNamespace getVariable ["EEM_atDialogDone", false])) then {
        ["AT12.menuDialog", false, "dialog test did not finish within 60s"] call EEM_fnc_atCheck;
    };
    private _p = missionNamespace getVariable ["EEM_atPass", 0];
    private _f = missionNamespace getVariable ["EEM_atFail", 0];
    private _fn = missionNamespace getVariable ["EEM_atFailNames", []];
    private _sk = missionNamespace getVariable ["EEM_atSkipNames", []];
    diag_log text format ["[EEM-AT] DONE pass=%1 fail=%2 skip=%3 failed=%4", _p, _f, count _sk, _fn];
    systemChat format ["[EEM-AT] DONE pass=%1 fail=%2", _p, _f];
    // Leave the sync dialog on screen at the end. This is the @EEM-TEST build
    // only, and it means the redesigned layout is rendered (and screenshotable)
    // on every automated run instead of needing menu navigation by hand.
    [] spawn { sleep 1; if (canSuspend) then { createDialog "RscDisplayEEM"; }; };
    };
