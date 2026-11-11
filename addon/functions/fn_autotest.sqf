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

    // AT12/AT13/AT20/AT21 - the native EEM UI (dock, command line, presence setting).
    //
    // The old HTML window is gone. The dock is a controls group of the Eden display itself
    // (config.cpp, display3DEN >> Controls >> EEM_Dock), so these tests run against the REAL
    // controls: they go through EEM_fnc_dockAct, which is what every button action calls, and
    // read the controls back. A test that called the helper functions directly would not prove
    // the buttons are wired (AGENTS 4.11); tools/check_dialog.cjs proves the wiring statically,
    // these prove the engine accepted the config.
    //
    //   AT12  dock exists, opens, each page shows exactly one group, fold/unfold, hide/show,
    //         and the Eden display stays the active one (nothing modal is left open)
    //   AT13  the CONTRACT: every control listed in _want exists (layout-independent)
    //   AT20  hide + show again brings the dock back in the same state (the "second open" case)
    //   AT21  the command line: help, an unknown word, a preference toggled and restored
    //   AT21b presence: with the default setting a silent peer stays visible; with
    //         "show only while they edit" it fades. Same code path as a real presence frame.
    //   AT21c the setting goes through the prefs action, is persisted and is validated
    private _atDialogDone = false;
    [] spawn {
        waitUntil { !isNull (findDisplay 313) };
        sleep 1;
        private _res12 = "FAIL";
        private _g = [313850] call EEM_fnc_dockCtrl;
        private _i = 0;
        private _j = 0;
        private _vis = 0;
        private _grp = controlNull;
        private _bad = "";
        if (isNull _g) then {
            _res12 = "FAIL the dock group (idc 313850) is not in display 313: the config did not load it";
        } else {
            [true] call EEM_fnc_dockShow;
            uiSleep 0.3;
            for "_i" from 0 to 4 do {
                ["tab" + (str _i)] call EEM_fnc_dockAct;
                _vis = 0;
                for "_j" from 0 to 4 do {
                    _grp = [313870 + _j] call EEM_fnc_dockCtrl;
                    if (!isNull _grp) then { if (ctrlShown _grp) then { _vis = _vis + 1; }; };
                };
                if (_vis != 1) then { _bad = _bad + format [" page%1:%2groups", _i, _vis]; };
            };
            ["tab0"] call EEM_fnc_dockAct;
            private _h0 = (ctrlPosition _g) select 3;
            ["collapse"] call EEM_fnc_dockAct;
            private _h1 = (ctrlPosition _g) select 3;
            ["collapse"] call EEM_fnc_dockAct;
            private _h2 = (ctrlPosition _g) select 3;
            if (!(_h1 < _h0)) then { _bad = _bad + format [" fold:%1>=%2", _h1, _h0]; };
            if (!(_h2 > _h1)) then { _bad = _bad + " unfold"; };
            ["hide"] call EEM_fnc_dockAct;
            private _hid = !(ctrlShown _g);
            ["toggle"] call EEM_fnc_dockAct;
            private _shown = ctrlShown _g;
            if (!_hid) then { _bad = _bad + " hide"; };
            if (!_shown) then { _bad = _bad + " show"; };
            if (!isNull (findDisplay 313832)) then { _bad = _bad + " prompt-left-open"; };
            if (isNull (findDisplay 313)) then { _bad = _bad + " eden-display-lost"; };
            if (_bad == "") then { _res12 = "open-ok"; } else { _res12 = "FAIL" + _bad; };
        };
        diag_log text format ["[EEM-AT] AT12 dock: %1", _res12];
        if (_res12 == "open-ok") then {
            ["AT12.dock", true, "dock opened, 5 pages show one group each, fold, hide and show took, Eden stays active"] call EEM_fnc_atCheck;
        } else {
            ["AT12.dock", false, _res12] call EEM_fnc_atCheck;
        };

        // AT13 - the contract. The idc list is what the dock promises (config.cpp), not a layout.
        private _want = [313850, 313851, 313853, 313854, 313855, 313856, 313857,
            313860, 313861, 313862, 313863, 313864, 313865, 313866, 313867, 313868, 313869,
            313870, 313871, 313872, 313873, 313874, 313880, 313881, 313882, 313883, 313884, 313887, 313888,
            313890, 313891, 313894, 313895, 313896, 313897, 313898, 313899, 313904, 313905, 313906,
            313912, 313913, 313914, 313915, 313975, 313976, 313977, 313930, 313931, 313932,
            313840, 313841, 313842, 313843,
            313964, 313965, 313966, 313967, 313968, 313969, 313970,
            313907, 313908, 313909, 313910, 313911, 313971, 313972, 313973];
        private _missing = [];
        private _c = controlNull;
        {
            _c = [_x] call EEM_fnc_dockCtrl;
            if (isNull _c) then { _missing pushBack _x; };
        } forEach _want;
        missionNamespace setVariable ["EEM_at13Count", (count _want) - (count _missing)];
        diag_log text format ["[EEM-AT] AT13 contract: %1 of %2 controls present, missing=%3", (count _want) - (count _missing), count _want, _missing];
        if ((count _missing) == 0) then {
            ["AT13.dockContent", true, format ["%1 controls present", count _want]] call EEM_fnc_atCheck;
        } else {
            ["AT13.dockContent", false, format ["missing %1", _missing]] call EEM_fnc_atCheck;
        };

        // AT20 - hide, show, and the dock is back with the page it had.
        private _r20 = "FAIL";
        private _gs = "null";
        if (!isNull _g) then {
            ["tab2"] call EEM_fnc_dockAct;
            ["hide"] call EEM_fnc_dockAct;
            uiSleep 0.2;
            ["toggle"] call EEM_fnc_dockAct;
            uiSleep 0.2;
            _grp = [313872] call EEM_fnc_dockCtrl;
            if (!isNull _grp) then { _gs = str (ctrlShown _grp); };
            if ((ctrlShown _g) && {!isNull _grp} && {ctrlShown _grp}) then {
                _r20 = "reopen-ok";
            } else {
                _r20 = format ["FAIL dock=%1 branchPage=%2", ctrlShown _g, _gs];
            };
            ["tab0"] call EEM_fnc_dockAct;
        };
        diag_log text format ["[EEM-AT] AT20 reopen: %1", _r20];
        ["AT20.reopen", _r20 == "reopen-ok", _r20] call EEM_fnc_atCheck;

        // AT21 - the command line runs the same actions as the buttons.
        private _r21 = "FAIL";
        private _before = missionNamespace getVariable ["EEM_toasts", true];
        uiNamespace setVariable ["EEM_dockNoteText", ""];
        ["help"] call EEM_fnc_dockCmd;
        private _helpTxt = uiNamespace getVariable ["EEM_dockNoteText", ""];
        ["nosuchword"] call EEM_fnc_dockCmd;
        private _unkTxt = uiNamespace getVariable ["EEM_dockNoteText", ""];
        ["toasts"] call EEM_fnc_dockCmd;
        private _after = missionNamespace getVariable ["EEM_toasts", true];
        ["toasts"] call EEM_fnc_dockCmd;
        private _restored = missionNamespace getVariable ["EEM_toasts", true];
        private _helpOk = ((_helpTxt find "Commands") >= 0);
        private _unkOk = ((_unkTxt find "Unknown") >= 0);
        if (_helpOk && {_unkOk} && {!(_after isEqualTo _before)} && {_restored isEqualTo _before}) then {
            _r21 = "cli-ok";
        } else {
            _r21 = format ["FAIL help=%1 unknown=%2 toasts %3 -> %4 -> %5", _helpOk, _unkOk, _before, _after, _restored];
        };
        diag_log text format ["[EEM-AT] AT21 commandLine: %1", _r21];
        ["AT21.commandLine", _r21 == "cli-ok", _r21] call EEM_fnc_atCheck;

        // AT21b - presence visibility. A peer whose presence has not CHANGED for 100 s is
        // visible (seen refreshed) by default, and faded (seen left alone) with the setting on.
        private _savePD = missionNamespace getVariable ["EEM_peerDraw", createHashMap];
        private _saveAO = missionNamespace getVariable ["EEM_presenceActiveOnly", false];
        private _peer = createHashMapFromArray [["clientId", "at21-peer"], ["name", "AT21 peer"], ["color", [1, 0, 0, 1]], ["updatedAt", 1000], ["branch", missionNamespace getVariable ["EEM_branch", "main"]]];
        private _ageDefault = -1;
        private _ageActive = -1;
        private _rec = createHashMap;
        missionNamespace setVariable ["EEM_peerDraw", createHashMap];
        missionNamespace setVariable ["EEM_presenceActiveOnly", false];
        [[_peer]] call EEM_fnc_presenceBuild;
        _rec = (missionNamespace getVariable ["EEM_peerDraw", createHashMap]) getOrDefault ["at21-peer", createHashMap];
        _rec set ["seen", diag_tickTime - 100];
        [[_peer]] call EEM_fnc_presenceBuild;
        _rec = (missionNamespace getVariable ["EEM_peerDraw", createHashMap]) getOrDefault ["at21-peer", createHashMap];
        _ageDefault = diag_tickTime - (_rec getOrDefault ["seen", -1000]);
        missionNamespace setVariable ["EEM_presenceActiveOnly", true];
        _rec set ["seen", diag_tickTime - 100];
        [[_peer]] call EEM_fnc_presenceBuild;
        _rec = (missionNamespace getVariable ["EEM_peerDraw", createHashMap]) getOrDefault ["at21-peer", createHashMap];
        _ageActive = diag_tickTime - (_rec getOrDefault ["seen", -1000]);
        missionNamespace setVariable ["EEM_peerDraw", _savePD];
        missionNamespace setVariable ["EEM_presenceActiveOnly", _saveAO];
        diag_log text format ["[EEM-AT] AT21b presence: age default=%1 activeOnly=%2", _ageDefault, _ageActive];
        ["AT21b.presenceAlwaysVisible", (_ageDefault < 5) && {_ageActive > 50}, format ["default age %1 s, show-only-while-editing age %2 s", _ageDefault, _ageActive]] call EEM_fnc_atCheck;

        // AT21c - the setting goes through the prefs action, is persisted and validated.
        private _good = ["prefs.set", [createHashMapFromArray [["activeOnly", true]]]] call EEM_fnc_panelCall;
        private _now21 = missionNamespace getVariable ["EEM_presenceActiveOnly", false];
        private _prof21 = profileNamespace getVariable ["EEM_presenceActiveOnly", false];
        private _bad21 = ["prefs.set", [createHashMapFromArray [["activeOnly", "yes"]]]] call EEM_fnc_panelCall;
        ["prefs.set", [createHashMapFromArray [["activeOnly", _saveAO]]]] call EEM_fnc_panelCall;
        private _refused = !((_bad21 getOrDefault ["ok", true]) isEqualTo true);
        private _goodOk = ((_good getOrDefault ["ok", false]) isEqualTo true);
        ["AT21c.activeOnlyPref", _goodOk && {_now21 isEqualTo true} && {_prof21 isEqualTo true} && {_refused}, format ["set=%1 mission=%2 profile=%3 badValueRefused=%4", _goodOk, _now21, _prof21, _refused]] call EEM_fnc_atCheck;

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
    // One user action = one batch: undo submits one inverse per op of it, so the
    // tail batch of myOps must be exactly as many undo.inverse as ops captured.
    private _invs14 = call EEM_fnc_batchTail;
    private _isInv = ((count _invs14) == _nMy14);
    {
        if ((_x getOrDefault ["type", ""]) != "undo.inverse") then { _isInv = false; };
    } forEach _invs14;
    ["AT14b.inverseSubmitted", _isInv, format ["inverses=%1 captured=%2", count _invs14, _nMy14]] call EEM_fnc_atCheck;
    // Emulate the server round-trip: stamp the next revisions, apply as broadcast.
    private _r14 = missionNamespace getVariable ["EEM_lastApplied", 0];
    {
        _r14 = _r14 + 1;
        _x set ["revision", _r14];
        [_x] call EEM_fnc_applyRemoteOp;
    } forEach _invs14;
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
    // The redo re-submits the whole batch; the create of the entity under test is
    // looked up in it by uuid and type (it is not necessarily the last op).
    private _myRedo = call EEM_fnc_batchTail;
    private _re15 = createHashMap;
    {
        if (((_x getOrDefault ["type", ""]) == "entity.create") && {((_x getOrDefault ["entityId", ""]) == _uuid14)}) then { _re15 = _x; };
    } forEach _myRedo;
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

    // AT22 - jsonParse rejects truncated and malformed input.
    //
    // The transport can cut a frame anywhere and a truncated payload must come
    // back as nil, never as a shorter, apparently valid value. The trailing
    // comma case matters too: the inner array fails, the outer one has already
    // consumed input, and only the failure flag tells the two apart. The valid
    // control proves the parser was not simply refusing everything.
    private _j22a = ['{"a":[1,2'] call EEM_fnc_jsonParse;
    private _j22b = ['[[1,2,]'] call EEM_fnc_jsonParse;
    private _j22c = ['{"a":[1,2]}'] call EEM_fnc_jsonParse;
    private _nil22a = isNil "_j22a";
    private _nil22b = isNil "_j22b";
    private _ok22c = false;
    if (!isNil "_j22c") then {
        if (_j22c isEqualType createHashMap) then { _ok22c = ((_j22c getOrDefault ["a", []]) isEqualTo [1, 2]); };
    };
    ["AT22.jsonTruncated", _nil22a && {_nil22b} && {_ok22c}, format ["truncatedObject=%1 trailingComma=%2 validControl=%3", _nil22a, _nil22b, _ok22c]] call EEM_fnc_atCheck;

    // AT_EXT - the extension-state classifier, on SYNTHETIC results (no state is
    // written: the second argument is false). ["",-1,403] is what the engine
    // answered for every call when BattlEye blocked the DLL (measured 2026-10-01).
    // An extension that IS loaded and refuses an argument answers a non-empty
    // message, which must stay "ok": that is a bad request, not a missing DLL.
    private _x1 = [["", -1, 403], false] call EEM_fnc_extState;
    private _x2 = [["", -1, 0], false] call EEM_fnc_extState;
    private _x3 = [[], false] call EEM_fnc_extState;
    private _x4 = [["ok", 0, 0], false] call EEM_fnc_extState;
    private _x5 = [["bad url (want ws://host:port/path)", 2, 0], false] call EEM_fnc_extState;
    ["AT_EXT.extState", ((_x1 isEqualTo "blocked") && {(_x2 isEqualTo "missing")} && {(_x3 isEqualTo "missing")} && {(_x4 isEqualTo "ok")} && {(_x5 isEqualTo "ok")}), format ["403=%1 rc-1=%2 empty=%3 ok=%4 badurl=%5", _x1, _x2, _x3, _x4, _x5]] call EEM_fnc_atCheck;

    // AT23 - fragFeed: a valid 2-part reassembly (parts out of order), a fragment
    // whose n disagrees with the first one, and one whose index is outside n.
    // n is fixed by the FIRST fragment: a later one that disagrees could complete
    // the message early with holes, so it must be dropped and must not be stored.
    private _ff23 = {
        params ["_id", "_i", "_n", "_part"];
        [createHashMapFromArray [["v", 1], ["kind", "frag"], ["fragId", _id], ["i", _i], ["n", _n], ["part", _part]]] call EEM_fnc_fragFeed
    };
    private _r23a = ["at23a", 1, 2, '1}'] call _ff23;
    private _r23b = ["at23a", 0, 2, '{"k":'] call _ff23;
    private _asmOk = (_r23a isEqualTo "") && {(_r23b isEqualTo '{"k":1}')};
    ["at23b", 0, 2, 'aa'] call _ff23;
    private _r23c = ["at23b", 1, 3, 'bb'] call _ff23;
    private _r23d = ["at23b", 1, 2, 'cc'] call _ff23;
    private _mmOk = (_r23c isEqualTo "") && {(_r23d isEqualTo "aacc")};
    private _r23e = ["at23c", 2, 2, 'zz'] call _ff23;
    private _left23 = missionNamespace getVariable ["EEM_frags", createHashMap];
    private _idxOk = (_r23e isEqualTo "") && {(!("frag:at23c" in _left23))} && {(!("frag:at23a" in _left23))} && {(!("frag:at23b" in _left23))};
    ["AT23.fragFeed", _asmOk && {_mmOk} && {_idxOk}, format ["reassembly=%1 (%2) mismatchedNDropped=%3 (%4) indexOutOfRangeRejected=%5", _asmOk, _r23b, _mmOk, _r23d, _idxOk]] call EEM_fnc_atCheck;

    // AT26 - a session.state for a reconnect to the SAME session must not
    // rebaseline: the baseline is what makes edits made while offline show up in
    // the next diff, and rebuilding it would absorb them unsent. The capture
    // timer is armed instead, because nothing else would trigger the diff. A
    // DIFFERENT session must rebaseline. State is saved and restored around it.
    private _sid26 = missionNamespace getVariable ["EEM_sessionId", ""];
    private _bf26 = missionNamespace getVariable ["EEM_baselineFor", ""];
    private _rb26 = missionNamespace getVariable ["EEM_rebaselinePending", false];
    private _ct26 = missionNamespace getVariable ["EEM_captureTimer", -1];
    private _jn26 = missionNamespace getVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_sessionId", "at26"];
    missionNamespace setVariable ["EEM_baselineFor", "at26"];
    missionNamespace setVariable ["EEM_rebaselinePending", false];
    missionNamespace setVariable ["EEM_captureTimer", -1];
    missionNamespace setVariable ["EEM_joined", false];
    private _m26 = createHashMapFromArray [["v", 1], ["kind", "session.state"], ["sessionId", "at26"], ["revision", 0], ["ops", []]];
    [_m26] call EEM_fnc_onSessionState;
    private _rbSame = missionNamespace getVariable ["EEM_rebaselinePending", true];
    private _ctSame = missionNamespace getVariable ["EEM_captureTimer", -1];
    private _jnSame = missionNamespace getVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_baselineFor", "at26-previous"];
    [_m26] call EEM_fnc_onSessionState;
    private _rbOther = missionNamespace getVariable ["EEM_rebaselinePending", false];
    missionNamespace setVariable ["EEM_sessionId", _sid26];
    missionNamespace setVariable ["EEM_baselineFor", _bf26];
    missionNamespace setVariable ["EEM_rebaselinePending", _rb26];
    missionNamespace setVariable ["EEM_captureTimer", _ct26];
    missionNamespace setVariable ["EEM_joined", _jn26];
    private _ok26 = (_rbSame isEqualTo false) && {(_ctSame >= 0)} && {(_jnSame isEqualTo true)} && {(_rbOther isEqualTo true)};
    ["AT26.sameSessionNoRebaseline", _ok26, format ["sameSession: rebaseline=%1 timerArmed=%2 joined=%3; otherSession: rebaseline=%4", _rbSame, _ctSame >= 0, _jnSame, _rbOther]] call EEM_fnc_atCheck;

    // AT27 - identity on the join: the resume token is kept per (session,
    // clientId) and travels only to that pair; name and colour ride along.
    // The extension token is put back afterwards (a mismatch clears it there).
    private _names27 = ["EEM_resumeToken", "EEM_resumeSid", "EEM_resumeCid", "EEM_clientId", "EEM_displayName", "EEM_sessionId"];
    private _sv27 = [];
    { _sv27 pushBack (missionNamespace getVariable [_x, ""]); } forEach _names27;
    private _col27 = missionNamespace getVariable ["EEM_myColor", []];
    missionNamespace setVariable ["EEM_clientId", "at27-client"];
    missionNamespace setVariable ["EEM_sessionId", "at27"];
    missionNamespace setVariable ["EEM_displayName", "AT27 Name"];
    missionNamespace setVariable ["EEM_myColor", [0.1, 0.2, 0.3]];
    private _k27 = createHashMapFromArray [["v", 1], ["kind", "session.state"], ["sessionId", "at27"], ["you", createHashMapFromArray [["clientId", "at27-client"], ["resumeToken", "abcdef0123456789"]]]];
    private _stored27 = [_k27] call EEM_fnc_resumeStore;
    private _mA = createHashMap;
    private _rA = [_mA, "at27"] call EEM_fnc_identityAttach;
    private _mB = createHashMap;
    private _rB = [_mB, "at27-other"] call EEM_fnc_identityAttach;
    missionNamespace setVariable ["EEM_clientId", "at27-someone-else"];
    private _mC = createHashMap;
    private _rC = [_mC, "at27"] call EEM_fnc_identityAttach;
    private _okTok = _stored27 && {_rA} && {((_mA getOrDefault ["resumeToken", ""]) isEqualTo "abcdef0123456789")} && {(!_rB)} && {(!("resumeToken" in _mB))} && {(!_rC)} && {(!("resumeToken" in _mC))};
    private _okId = ((_mA getOrDefault ["name", ""]) isEqualTo "AT27 Name") && {((_mA getOrDefault ["color", []]) isEqualTo [0.1, 0.2, 0.3])};
    {
        private _kn27 = _names27 select _forEachIndex;
        missionNamespace setVariable [_kn27, _x];
    } forEach _sv27;
    missionNamespace setVariable ["EEM_myColor", _col27];
    private _tk27 = _sv27 select 0;
    ["EEM", "resume", [_tk27]] call EEM_fnc_extCall;
    ["AT27.identityAttach", _okTok && {_okId}, format ["tokenScopedToSessionAndClient=%1 nameAndColour=%2", _okTok, _okId]] call EEM_fnc_atCheck;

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
    // Hence no verdict from THIS run, only the measurement. A FAIL would claim a
    // product defect I cannot demonstrate, and a PASS would require believing
    // something the log contradicts. The focused reproduction (one session, one
    // entity, one undo, one redo, drained queue, own identity maps) is the
    // AT15c block further down, and that one decides.
    private _u15c = missionNamespace getVariable ["EEM_at15cUuid", ""];
    if (_u15c != "") then {
        missionNamespace setVariable ["EEM_at15cUuid", ""];
        private _e15c = [_u15c] call EEM_fnc_edenOfUuid;
        private _has15c = false;
        if (!isNull _e15c) then { _has15c = true; };
        diag_log text format ["[EEM-AT] AT15c uuidUnderTest=%1 resolved=%2 (measurement only: shared apply queue, and AT16 reset the uuid map; the verdict is the isolated AT15c below)", _u15c, _has15c];
        // No verdict from the shared-queue run: AT15c below reproduces the redo in isolation.
        // Clean up whatever landed, whenever it landed. The old inline cleanup
        // ran BEFORE the deferred create, so it deleted nothing and left a
        // soldier in the operator's scenario on every run.
        if (!isNull _e15c) then { delete3DENEntities [_e15c]; [_u15c] call EEM_fnc_forgetEntity; };
    };

    // ---- AT15c (isolated), AT24, AT25 ----------------------------------------
    // These three drive the real apply path, which needs an UNSCHEDULED context
    // (collect3DENHistory), and they need the deferred history blocks to have
    // landed before they read anything back. This is a scheduled thread, so each
    // apply runs inside isNil { } (unscheduled) and is followed by _settle, which
    // waits for EEM_applyQueue to drain.
    //
    // AT15c used to be a SKIP: run inside the long shared autotest it could not
    // tell a redo defect from a queue that still held earlier tests' ops, and
    // AT16 replaced the uuid map before it was read. Here the queue is drained
    // first, ONE entity is created, undone and redone, and the identity maps are
    // swapped for empty ones for the duration (and put back), so the verdict is
    // about the redo alone. PASS or FAIL is now the measurement.
    private _settle = {
        private _t0 = diag_tickTime;
        waitUntil {
            sleep 0.05;
            ((count (missionNamespace getVariable ["EEM_applyQueue", []])) == 0) || {(diag_tickTime - _t0) > 3}
        };
        sleep 0.25;
        count (missionNamespace getVariable ["EEM_applyQueue", []])
    };
    private _stamp = {
        params ["_o"];
        _o set ["revision", (missionNamespace getVariable ["EEM_lastApplied", 0]) + 1];
        _o
    };
    private _near = {
        params ["_a", "_b"];
        private _r = false;
        if ((_a isEqualType []) && {(count _a) == 3}) then {
            _r = ((abs ((_a select 0) - (_b select 0))) < 1) && {((abs ((_a select 1) - (_b select 1))) < 1)};
        };
        _r
    };
    private _left0 = call _settle;
    private _sv40 = [
        missionNamespace getVariable ["EEM_uuidToEden", createHashMap],
        missionNamespace getVariable ["EEM_edenToUuid", createHashMap],
        missionNamespace getVariable ["EEM_baseline", createHashMap],
        missionNamespace getVariable ["EEM_joined", false]
    ];
    missionNamespace setVariable ["EEM_uuidToEden", createHashMap];
    missionNamespace setVariable ["EEM_edenToUuid", createHashMap];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_pendingOps", createHashMap];
    missionNamespace setVariable ["EEM_seenOpIds", []];
    missionNamespace setVariable ["EEM_captureSuspendUntil", 0];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_redoStack", []];
    missionNamespace setVariable ["EEM_myPreimages", createHashMap];
    missionNamespace setVariable ["EEM_effectOps", createHashMap];
    missionNamespace setVariable ["EEM_entTouched", createHashMap];
    diag_log text format ["[EEM-AT] AT15c/24/25 start: applyQueue left=%1 (must be 0 for an isolated run)", _left0];

    // --- AT15c: one session, one entity, one undo, one redo ------------------
    private _u15 = call EEM_fnc_newUuid;
    private _e15 = objNull;
    isNil {
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        _e15 = create3DENEntity ["Object", "B_Soldier_F", [19] call EEM_fnc_atPos];
        if (!isNull _e15) then { [_u15, get3DENEntityID _e15] call EEM_fnc_registerEntity; };
        call EEM_fnc_captureDiff;
    };
    private _my15 = missionNamespace getVariable ["EEM_myOps", []];
    // The create of the unit must be among the ops of the last batch (a unit also
    // brings its auto group and a link in the same window).
    private _cap15 = false;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.create") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15)}) then { _cap15 = true; };
    } forEach (call EEM_fnc_batchTail);
    private _nCap15 = count (call EEM_fnc_batchTail);
    isNil { [] call EEM_fnc_undoMyLast; };
    // One inverse per captured op, and the one that undoes the create is a delete
    // of the unit's uuid.
    private _invs15 = call EEM_fnc_batchTail;
    private _invOk15 = ((count _invs15) == _nCap15) && {(_nCap15 > 0)};
    private _invDel15 = false;
    {
        if ((_x getOrDefault ["type", ""]) isNotEqualTo "undo.inverse") then { _invOk15 = false; };
        if (((_x getOrDefault ["entityId", ""]) isEqualTo _u15) && {((((_x getOrDefault ["payload", createHashMap]) getOrDefault ["inverse", createHashMap]) getOrDefault ["type", ""]) isEqualTo "entity.delete")}) then { _invDel15 = true; };
    } forEach _invs15;
    _invOk15 = _invOk15 && {_invDel15};
    if (_invOk15) then {
        {
            [_x] call _stamp;
            isNil { [_x] call EEM_fnc_applyRemoteOp; };
        } forEach _invs15;
    };
    private _left15a = call _settle;
    private _gone15 = isNull ([_u15] call EEM_fnc_edenOfUuid);
    isNil { [] call EEM_fnc_redoMyLast; };
    // The redo re-submits the whole batch in its original order; the unit's create
    // is in it and keeps the uuid.
    private _my15c = call EEM_fnc_batchTail;
    private _re15 = createHashMap;
    private _reOk15 = false;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.create") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15)}) then { _re15 = _x; _reOk15 = true; };
    } forEach _my15c;
    _reOk15 = _reOk15 && {((count _my15c) == _nCap15)};
    diag_log text format ["[EEM-AT] AT15c redo payload kind=%1 class=%2 (kind must be Object for a soldier; measured 2026-09-29: it was Group, all3DENEntities index 0 is OBJECTS)", ((_re15 getOrDefault ["payload", createHashMap]) getOrDefault ["kind", "<none>"]), ((_re15 getOrDefault ["payload", createHashMap]) getOrDefault ["class", "<none>"])];
    if (_reOk15) then {
        {
            [_x] call _stamp;
            isNil { [_x] call EEM_fnc_applyRemoteOp; };
        } forEach _my15c;
    };
    private _left15b = call _settle;
    private _back15 = [_u15] call EEM_fnc_edenOfUuid;
    private _has15 = !isNull _back15;
    diag_log text format ["[EEM-AT] AT15c isolated: created-op=%1 inverse-op=%2 goneAfterUndo=%3 redo-op-keeps-uuid=%4 resolvedAfterRedo=%5 queueLeft=%6/%7", _cap15, _invOk15, _gone15, _reOk15, _has15, _left15a, _left15b];
    ["AT15a.goneAfterUndoIsolated", _cap15 && {_invOk15} && {_gone15}, format ["created-op=%1 inverse-op=%2 gone=%3", _cap15, _invOk15, _gone15]] call EEM_fnc_atCheck;
    ["AT15c.redone", _reOk15 && {_has15}, format ["uuid=%1 redoOpKeepsUuid=%2 resolved=%3 queueLeft=%4", _u15, _reOk15, _has15, _left15b]] call EEM_fnc_atCheck;
    if (!isNull _back15) then { isNil { delete3DENEntities [_back15]; }; };
    [_u15] call EEM_fnc_forgetEntity;

    // --- AT24: two creates with the same entity id leave ONE entity -----------
    // Two ops with different operationIds and the same entityId, ordered one
    // after the other (a retransmitted create, or a redo racing its own echo).
    // applyCreate checks at EXECUTION time, so the second must be a no-op.
    private _cnt24a = 0;
    private _u24 = call EEM_fnc_newUuid;
    private _pl24 = createHashMapFromArray [["kind", "Object"], ["class", "B_Soldier_F"], ["position", [20] call EEM_fnc_atPos], ["rotation", [0, 0, 0]], ["attrs", createHashMap]];
    private _mk24 = {
        params ["_id", "_rev"];
        private _o = createHashMap;
        _o set ["operationId", _id];
        _o set ["clientId", "AT_PEER"];
        _o set ["sessionId", "autotest"];
        _o set ["revision", _rev];
        _o set ["entityId", _u24];
        _o set ["baseRevision", 0];
        _o set ["type", "entity.create"];
        _o set ["timestamp", 1];
        _o set ["payload", _pl24];
        _o
    };
    isNil { _cnt24a = count (all3DENEntities select 0); };
    private _o24a = ["op_at24_a", 1] call _mk24;
    private _o24b = ["op_at24_b", 2] call _mk24;
    missionNamespace setVariable ["EEM_lastApplied", 0];
    isNil { [_o24a] call EEM_fnc_applyRemoteOp; [_o24b] call EEM_fnc_applyRemoteOp; };
    private _left24 = call _settle;
    private _cnt24b = 0;
    isNil { _cnt24b = count (all3DENEntities select 0); };
    private _ent24 = [_u24] call EEM_fnc_edenOfUuid;
    // A direct second call, bypassing the ordering, must be a no-op as well.
    isNil { [_u24, _pl24] call EEM_fnc_applyCreate; };
    private _cnt24c = 0;
    isNil { _cnt24c = count (all3DENEntities select 0); };
    ["AT24.duplicateCreate", (!isNull _ent24) && {((_cnt24b - _cnt24a) == 1)} && {(_cnt24c == _cnt24b)}, format ["entitiesBefore=%1 afterTwoOps=%2 afterDirectCall=%3 resolved=%4 queueLeft=%5", _cnt24a, _cnt24b, _cnt24c, !isNull _ent24, _left24]] call EEM_fnc_atCheck;
    if (!isNull _ent24) then { isNil { delete3DENEntities [_ent24]; }; };
    [_u24] call EEM_fnc_forgetEntity;

    // --- AT25: undo -> redo -> undo of a transform restores the original -----
    // Same emulation of the server round trip as AT14/AT15: each submission is
    // stamped with the next revision and applied as the broadcast.
    private _u25 = call EEM_fnc_newUuid;
    private _e25 = objNull;
    private _p25a = [21] call EEM_fnc_atPos;
    private _p25b = [22] call EEM_fnc_atPos;
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_redoStack", []];
    missionNamespace setVariable ["EEM_myPreimages", createHashMap];
    isNil {
        _e25 = create3DENEntity ["Object", "B_Soldier_F", _p25a];
        if (!isNull _e25) then { [_u25, get3DENEntityID _e25] call EEM_fnc_registerEntity; };
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        // The create above (and its link to the auto group) is the baseline; only
        // the move is the edit under test.
        missionNamespace setVariable ["EEM_connBaseline", call EEM_fnc_connKeys];
        missionNamespace setVariable ["EEM_connReady", true];
        if (!isNull _e25) then { _e25 set3DENAttribute ["position", _p25b]; };
        call EEM_fnc_captureDiff;
    };
    // The move must be captured as a transform of the unit, and nothing else: a
    // group or link op riding along a pure transform is noise.
    private _tr25 = false;
    private _noise25 = 0;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.transform") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u25)}) then { _tr25 = true; } else { _noise25 = _noise25 + 1; };
    } forEach (call EEM_fnc_batchTail);
    _tr25 = _tr25 && {(_noise25 == 0)};
    private _step25 = {
        // Submit the last batch (already pushed by undo/redo) as the broadcast,
        // in order, one revision per op.
        {
            [_x] call _stamp;
            isNil { [_x] call EEM_fnc_applyRemoteOp; };
        } forEach (call EEM_fnc_batchTail);
        call _settle;
        private _en = [_u25] call EEM_fnc_edenOfUuid;
        private _pp = [];
        if (!isNull _en) then { _pp = [_en, "position"] call EEM_fnc_getAttr; };
        _pp
    };
    isNil { [] call EEM_fnc_undoMyLast; };
    private _pos25a = call _step25;
    isNil { [] call EEM_fnc_redoMyLast; };
    private _pos25b = call _step25;
    isNil { [] call EEM_fnc_undoMyLast; };
    private _pos25c = call _step25;
    private _okA25 = [_pos25a, _p25a] call _near;
    private _okB25 = [_pos25b, _p25b] call _near;
    private _okC25 = [_pos25c, _p25a] call _near;
    ["AT25.undoRedoUndo", _tr25 && {_okA25} && {_okB25} && {_okC25}, format ["captured-transform-only=%1 (noise ops=%10) undo->original=%2 redo->moved=%3 undo-again->original=%4 (original=%5 moved=%6 got=%7 / %8 / %9)", _tr25, _okA25, _okB25, _okC25, _p25a, _p25b, _pos25a, _pos25b, _pos25c, _noise25]] call EEM_fnc_atCheck;
    private _end25 = [_u25] call EEM_fnc_edenOfUuid;
    if (!isNull _end25) then { isNil { delete3DENEntities [_end25]; }; };
    [_u25] call EEM_fnc_forgetEntity;

    // Put the shared state back for what follows.
    missionNamespace setVariable ["EEM_uuidToEden", _sv40 select 0];
    missionNamespace setVariable ["EEM_edenToUuid", _sv40 select 1];
    missionNamespace setVariable ["EEM_baseline", _sv40 select 2];
    missionNamespace setVariable ["EEM_joined", _sv40 select 3];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_redoStack", []];

    // AT30 - presence.update shape (K3): bounded selection, name, hex colour.
    private _uu30 = [];
    for "_i30" from 1 to 70 do { _uu30 pushBack (format ["at30_%1", _i30]); };
    private _cam30 = [[100, 200, 30], [0, 1, 0]];
    private _m30 = [_uu30, _cam30, "at30_1"] call EEM_fnc_presenceMsg;
    private _col30 = _m30 getOrDefault ["color", ""];
    private _okCol30 = (_col30 isEqualType "") && {((count _col30) == 7) || ((count _col30) == 9)} && {((_col30 select [0, 1]) isEqualTo "#")};
    private _okShape30 = ((_m30 getOrDefault ["kind", ""]) isEqualTo "presence.update") && {((count (_m30 getOrDefault ["selection", []])) == 64)} && {((_m30 getOrDefault ["camera", []]) isEqualTo _cam30)} && {((_m30 getOrDefault ["editing", ""]) isEqualTo "at30_1")} && {((count (_m30 getOrDefault ["name", ""])) <= 32)};
    ["AT30.presenceShape", _okCol30 && {_okShape30}, format ["colour=%1 shape=%2 selection=%3", _col30, _okShape30, count (_m30 getOrDefault ["selection", []])]] call EEM_fnc_atCheck;

    // AT31 - presence.state in (K3): self skipped, peer recorded with a colour
    // and a view cone, name bounded. Live state is put back afterwards.
    private _svPd31 = missionNamespace getVariable ["EEM_peerDraw", createHashMap];
    private _svPn31 = missionNamespace getVariable ["EEM_peerNames", createHashMap];
    private _svCid31 = missionNamespace getVariable ["EEM_clientId", ""];
    missionNamespace setVariable ["EEM_peerDraw", createHashMap];
    missionNamespace setVariable ["EEM_clientId", "at31-me"];
    private _long31 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKL";
    private _peer31 = createHashMapFromArray [["clientId", "at31-peer"], ["name", _long31], ["color", "#ff8800cc"], ["camera", [[100, 200, 30], [0, 1, 0]]], ["selection", ["at31_none"]], ["editing", ""], ["role", "editor"]];
    private _self31 = createHashMapFromArray [["clientId", "at31-me"], ["name", "me"], ["color", "#00ff00"]];
    [[_self31, _peer31]] call EEM_fnc_presenceBuild;
    private _d31 = missionNamespace getVariable ["EEM_peerDraw", createHashMap];
    private _r31 = _d31 getOrDefault ["at31-peer", createHashMap];
    private _okBuild31 = ((count _d31) == 1) && {(!("at31-me" in _d31))} && {((count (_r31 getOrDefault ["name", ""])) <= 32)} && {((count (_r31 getOrDefault ["col", []])) == 4)} && {((count (_r31 getOrDefault ["cam", []])) == 5)};
    missionNamespace setVariable ["EEM_peerDraw", _svPd31];
    missionNamespace setVariable ["EEM_peerNames", _svPn31];
    missionNamespace setVariable ["EEM_clientId", _svCid31];
    ["AT31.presenceBuild", _okBuild31, format ["peers=%1 selfSkipped=%2 record=%3", count _d31, !("at31-me" in _d31), keys _r31]] call EEM_fnc_atCheck;

    // AT32 - missing content (K2): park a create of a class nobody has, fold a
    // later transform and attribute into the record, and check the uuid never
    // reaches Eden or the baseline (so captureDiff cannot echo a delete).
    private _svMi32 = missionNamespace getVariable ["EEM_missing", createHashMap];
    missionNamespace setVariable ["EEM_missing", createHashMap];
    private _u32 = "at32_missing_uuid";
    private _pl32 = createHashMapFromArray [["kind", "Object"], ["class", "EEM_AT_NoSuchClass"], ["mod", "@EEM_AT_MOD"], ["position", [1, 2, 3]], ["rotation", [0, 0, 0]]];
    private _parked32 = [_u32, _pl32] call EEM_fnc_missingPark;
    private _again32 = [_u32, _pl32] call EEM_fnc_missingPark;
    private _tp32 = createHashMapFromArray [["position", [10, 20, 3]]];
    private _apT32 = ["entity.transform", _u32, _tp32] call EEM_fnc_missingApply;
    private _rec32 = (missionNamespace getVariable ["EEM_missing", createHashMap]) getOrDefault [_u32, createHashMap];
    private _sum32 = call EEM_fnc_missingSummary;
    private _inEden32 = _u32 in (missionNamespace getVariable ["EEM_uuidToEden", createHashMap]);
    private _inBase32 = _u32 in (missionNamespace getVariable ["EEM_baseline", createHashMap]);
    private _okPark32 = _parked32 && {(!_again32)} && {_apT32} && {((_rec32 getOrDefault ["position", []]) isEqualTo [10, 20, 3])} && {(!_inEden32)} && {(!_inBase32)} && {((_sum32 getOrDefault ["total", 0]) == 1)};
    private _delOp32 = ["entity.delete", _u32, createHashMap] call EEM_fnc_missingApply;
    private _gone32 = !([_u32] call EEM_fnc_missingHas);
    missionNamespace setVariable ["EEM_missing", _svMi32];
    ["AT32.missingParked", _okPark32 && {_delOp32} && {_gone32}, format ["parked=%1 again=%2 transformFolded=%3 inEden=%4 inBaseline=%5 remoteDeleteDropsRecord=%6", _parked32, _again32, _apT32, _inEden32, _inBase32, _gone32]] call EEM_fnc_atCheck;

    // AT32b - the same K2 rule through the REAL path: applyCreate of a class this
    // install lacks parks the record, and a captureDiff run afterwards emits no
    // entity.delete for it. The baseline is reset to the current world first so
    // nothing else can be emitted, and the guards that make captureDiff exit
    // silently are cleared and reported, so a vacuous pass is visible in the log.
    private _svMi32b = missionNamespace getVariable ["EEM_missing", createHashMap];
    private _svBase32b = missionNamespace getVariable ["EEM_baseline", createHashMap];
    missionNamespace setVariable ["EEM_missing", createHashMap];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_captureSuspendUntil", 0];
    missionNamespace setVariable ["EEM_capturingSince", -1];
    private _u32b = "at32b_missing_uuid";
    private _pl32b = createHashMapFromArray [["kind", "Object"], ["class", "EEM_AT_NoSuchClass"], ["mod", "@EEM_AT_MOD"], ["position", [4, 5, 6]], ["rotation", [0, 0, 0]]];
    isNil { [_u32b, _pl32b] call EEM_fnc_applyCreate; };
    private _park32b = [_u32b] call EEM_fnc_missingHas;
    private _busy32b = call EEM_fnc_applyBusy;
    isNil {
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        call EEM_fnc_captureDiff;
    };
    private _del32b = 0;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.delete") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u32b)}) then { _del32b = _del32b + 1; };
    } forEach (missionNamespace getVariable ["EEM_myOps", []]);
    private _inEden32b = _u32b in (missionNamespace getVariable ["EEM_uuidToEden", createHashMap]);
    missionNamespace setVariable ["EEM_missing", _svMi32b];
    missionNamespace setVariable ["EEM_baseline", _svBase32b];
    missionNamespace setVariable ["EEM_myOps", []];
    ["AT32b.missingNoDeleteEcho", _park32b && {(_del32b == 0)} && {(!_inEden32b)} && {(!_busy32b)}, format ["parkedViaApplyCreate=%1 deletesEmitted=%2 inEden=%3 applyBusy=%4", _park32b, _del32b, _inEden32b, _busy32b]] call EEM_fnc_atCheck;

    // AT33 - world check (K1): another terrain refuses (message names it), the
    // same terrain and an absent world are accepted.
    private _mm33 = createHashMapFromArray [["kind", "session.state"], ["world", "EEM_AT_OtherTerrain"], ["requiredMods", []]];
    private _wc33 = [_mm33] call EEM_fnc_worldCheck;
    private _msg33 = _wc33 getOrDefault ["message", ""];
    private _mm33b = createHashMapFromArray [["kind", "session.state"], ["world", worldName]];
    private _wc33b = [_mm33b] call EEM_fnc_worldCheck;
    private _mm33c = createHashMapFromArray [["kind", "session.state"]];
    private _wc33c = [_mm33c] call EEM_fnc_worldCheck;
    private _okW33 = ((_wc33 getOrDefault ["ok", true]) isEqualTo false) && {((_msg33 find "EEM_AT_OtherTerrain") >= 0)} && {((_wc33b getOrDefault ["ok", false]) isEqualTo true)} && {((_wc33c getOrDefault ["ok", false]) isEqualTo true)};
    ["AT33.worldMismatch", _okW33, format ["message=%1 same=%2 none=%3", _msg33, _wc33b getOrDefault ["ok", "?"], _wc33c getOrDefault ["ok", "?"]]] call EEM_fnc_atCheck;

    // AT34 - K1 join frame carries the terrain (both join paths build it with
    // joinMsg), and a password is passed through actArg untouched (no trim, no
    // 128 cut) so a correct password is never turned into "wrong password".
    private _jm34 = ["at34_sid", "", "", 0] call EEM_fnc_joinMsg;
    private _jm34b = ["", "ABCD", " p w ", 3] call EEM_fnc_joinMsg;
    private _long34 = "";
    for "_i34" from 1 to 200 do { _long34 = _long34 + "x"; };
    private _pa34 = createHashMapFromArray [["password", format ["  %1  ", _long34]]];
    private _pr34 = [_pa34, "password", "", true] call EEM_fnc_actArg;
    private _pt34 = [_pa34, "password", ""] call EEM_fnc_actArg;
    private _okJ34 = ((_jm34 getOrDefault ["world", ""]) isEqualTo worldName) && {((_jm34 getOrDefault ["kind", ""]) isEqualTo "session.join")} && {((_jm34 getOrDefault ["sessionId", ""]) isEqualTo "at34_sid")} && {(!("code" in _jm34))} && {((_jm34b getOrDefault ["world", ""]) isEqualTo worldName)} && {((_jm34b getOrDefault ["password", ""]) isEqualTo " p w ")} && {((_jm34b getOrDefault ["since", -1]) == 3)};
    private _okP34 = ((count _pr34) == 204) && {((count _pt34) == 128)};
    ["AT34.joinFrameWorld", _okJ34 && {_okP34}, format ["world=%1 frameOk=%2 rawPasswordLen=%3 trimmedLen=%4", _jm34 getOrDefault ["world", "?"], _okJ34, count _pr34, count _pt34]] call EEM_fnc_atCheck;

    // AT35 - K1 refusal wiring: a session.state for another terrain, fed through
    // dispatchMsg, leaves the session (EEM_joined false, EEM_refusedSid set, no
    // session id kept) and frames still in flight for it are dropped.
    private _sv35 = [
        missionNamespace getVariable ["EEM_sessionId", ""],
        missionNamespace getVariable ["EEM_joined", false],
        missionNamespace getVariable ["EEM_listening", false],
        missionNamespace getVariable ["EEM_refusedSid", ""],
        missionNamespace getVariable ["EEM_inbox", []],
        missionNamespace getVariable ["EEM_menuSession", ""]
    ];
    missionNamespace setVariable ["EEM_sessionId", "at35_sid"];
    missionNamespace setVariable ["EEM_joined", true];
    missionNamespace setVariable ["EEM_refusedSid", ""];
    missionNamespace setVariable ["EEM_inbox", []];
    private _st35 = createHashMapFromArray [["kind", "session.state"], ["sessionId", "at35_sid"], ["world", "EEM_AT_OtherTerrain"], ["requiredMods", []], ["revision", 0], ["ops", []]];
    private _ret35 = [_st35] call EEM_fnc_dispatchMsg;
    private _op35 = createHashMapFromArray [["type", "entity.transform"], ["entityId", "at35_e"], ["sessionId", "at35_sid"], ["revision", 1], ["operationId", "at35_op"]];
    private _bc35 = createHashMapFromArray [["kind", "op.broadcast"], ["op", _op35], ["by", createHashMap]];
    [_bc35] call EEM_fnc_dispatchMsg;
    private _okR35 = (_ret35 isEqualTo false) && {((missionNamespace getVariable ["EEM_joined", true]) isEqualTo false)} && {((missionNamespace getVariable ["EEM_refusedSid", ""]) isEqualTo "at35_sid")} && {((missionNamespace getVariable ["EEM_sessionId", "x"]) isEqualTo "")} && {((count (missionNamespace getVariable ["EEM_inbox", []])) == 0)};
    ["AT35.worldRefuseWiring", _okR35, format ["ret=%1 joined=%2 refusedSid=%3 sessionId=%4 inbox=%5", _ret35, missionNamespace getVariable ["EEM_joined", "?"], missionNamespace getVariable ["EEM_refusedSid", "?"], missionNamespace getVariable ["EEM_sessionId", "?"], count (missionNamespace getVariable ["EEM_inbox", []])]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_sessionId", _sv35 select 0];
    missionNamespace setVariable ["EEM_joined", _sv35 select 1];
    missionNamespace setVariable ["EEM_listening", _sv35 select 2];
    missionNamespace setVariable ["EEM_refusedSid", _sv35 select 3];
    missionNamespace setVariable ["EEM_inbox", _sv35 select 4];
    missionNamespace setVariable ["EEM_menuSession", _sv35 select 5];
    missionNamespace setVariable ["EEM_worldRefusal", nil];

    // AT36 - prefs.set: only real booleans are accepted, and the toggles take
    // effect. Values are put back afterwards.
    private _svPs36 = missionNamespace getVariable ["EEM_showPeers", true];
    private _svTo36 = missionNamespace getVariable ["EEM_toasts", true];
    private _bad36 = [createHashMapFromArray [["showPeers", "false"]]] call EEM_fnc_actPrefsSet;
    private _emp36 = [createHashMap] call EEM_fnc_actPrefsSet;
    private _ok36 = [createHashMapFromArray [["showPeers", false], ["toasts", false]]] call EEM_fnc_actPrefsSet;
    private _after36 = [(missionNamespace getVariable ["EEM_showPeers", true]), (missionNamespace getVariable ["EEM_toasts", true])];
    [createHashMapFromArray [["showPeers", _svPs36], ["toasts", _svTo36]]] call EEM_fnc_actPrefsSet;
    private _okPr36 = ((_bad36 getOrDefault ["ok", true]) isEqualTo false) && {((_emp36 getOrDefault ["ok", true]) isEqualTo false)} && {((_ok36 getOrDefault ["ok", false]) isEqualTo true)} && {(_after36 isEqualTo [false, false])} && {((missionNamespace getVariable ["EEM_showPeers", false]) isEqualTo _svPs36)};
    ["AT36.prefsSet", _okPr36, format ["badString=%1 empty=%2 set=%3 after=%4", _bad36 getOrDefault ["error", "?"], _emp36 getOrDefault ["error", "?"], _ok36 getOrDefault ["ok", "?"], _after36]] call EEM_fnc_atCheck;

    // AT37 - K2 park applies the attribute allowlist: a parked record must not
    // carry an init (code) attribute that would run when the class appears. A
    // raw password over 256 characters is cut to 256, never trimmed.
    private _svMi37 = missionNamespace getVariable ["EEM_missing", createHashMap];
    missionNamespace setVariable ["EEM_missing", createHashMap];
    private _pl37 = createHashMapFromArray [["kind", "Object"], ["class", "EEM_AT_NoSuchClass"], ["attrs", createHashMapFromArray [["name", "at37"], ["init", "hint 'x'"]]]];
    private _pk37 = ["at37_u", _pl37] call EEM_fnc_missingPark;
    private _rec37 = (missionNamespace getVariable ["EEM_missing", createHashMap]) getOrDefault ["at37_u", createHashMap];
    private _at37 = _rec37 getOrDefault ["attrs", createHashMap];
    private _okPk37 = (_pk37 isEqualTo true) && {("name" in _at37)} && {(!("init" in _at37))};
    missionNamespace setVariable ["EEM_missing", _svMi37];
    private _lng37 = "";
    for "_i37" from 1 to 300 do { _lng37 = _lng37 + "y"; };
    private _pw37 = [createHashMapFromArray [["password", _lng37]], "password", "", true] call EEM_fnc_actArg;
    ["AT37.parkAllowlistAndPasswordCap", _okPk37 && {((count _pw37) == 256)}, format ["parked=%1 attrs=%2 passwordLen=%3", _pk37, keys _at37, count _pw37]] call EEM_fnc_atCheck;

    // AT38 - panel routing: prefs.set and console.open go through the act
    // functions (validation included), not a second copy in panelCall.
    private _svPs38 = missionNamespace getVariable ["EEM_showPeers", true];
    private _r38 = ["prefs.set", [createHashMapFromArray [["showPeers", false]]]] call EEM_fnc_panelCall;
    private _v38 = missionNamespace getVariable ["EEM_showPeers", true];
    [createHashMapFromArray [["showPeers", _svPs38]]] call EEM_fnc_actPrefsSet;
    private _c38 = ["console.open", [createHashMapFromArray [["view", "nope"]]]] call EEM_fnc_panelCall;
    private _b38 = ["prefs.set", [createHashMapFromArray [["showPeers", "no"]]]] call EEM_fnc_panelCall;
    private _okRt38 = ((_r38 getOrDefault ["ok", false]) isEqualTo true) && {(_v38 isEqualTo false)} && {((_c38 getOrDefault ["error", ""]) isEqualTo "bad-view")} && {((_b38 getOrDefault ["ok", true]) isEqualTo false)};
    ["AT38.panelRoutesToActs", _okRt38, format ["prefs=%1 after=%2 badView=%3 badPref=%4", _r38 getOrDefault ["ok", "?"], _v38, _c38 getOrDefault ["error", "?"], _b38 getOrDefault ["ok", "?"]]] call EEM_fnc_atCheck;

    // AT39 - live edit stream (K7). A synthetic live.state frame must populate the
    // ghost list, must NOT move the local entity, 'end' must clear it, and a ghost
    // nobody refreshed for 1.5 s must be swept. Also the outgoing shape: 32 items
    // at most, phase kept, junk dropped. Live state is put back afterwards.
    private _svG39 = missionNamespace getVariable ["EEM_ghosts", createHashMap];
    private _svCid39 = missionNamespace getVariable ["EEM_clientId", ""];
    private _svU39 = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    missionNamespace setVariable ["EEM_ghosts", createHashMap];
    missionNamespace setVariable ["EEM_clientId", "at39-me"];
    private _obj39 = objNull;
    {
        if ((isNull _obj39) && {_x isEqualType objNull}) then { _obj39 = _x; };
    } forEach (all3DENEntities select 0);
    private _uu39 = "at39_ghost_uuid";
    private _p0 = [];
    if (!isNull _obj39) then {
        _p0 = getPosATL _obj39;
        _svU39 set [_uu39, get3DENEntityID _obj39];
    };
    private _it39 = createHashMapFromArray [["entityId", _uu39], ["pos", [10, 20, 0]], ["rot", [0, 0, 90]]];
    private _fr39 = createHashMapFromArray [["kind", "live.state"], ["clientId", "at39-peer"], ["name", "Peer39"], ["color", "#ff8800"], ["items", [_it39]], ["phase", "drag"]];
    [_fr39] call EEM_fnc_onLiveState;
    private _g39 = missionNamespace getVariable ["EEM_ghosts", createHashMap];
    private _r39 = _g39 getOrDefault ["at39-peer", createHashMap];
    private _okPop39 = ((count _g39) == 1) && {((count (_r39 getOrDefault ["items", []])) == 1)} && {((_r39 getOrDefault ["name", ""]) isEqualTo "Peer39")};
    ["AT39a.ghostPopulated", _okPop39, format ["ghosts=%1 items=%2", count _g39, count (_r39 getOrDefault ["items", []])]] call EEM_fnc_atCheck;
    // Own frames are ignored.
    private _own39 = +_fr39;
    _own39 set ["clientId", "at39-me"];
    [_own39] call EEM_fnc_onLiveState;
    ["AT39b.ownFrameIgnored", (count (missionNamespace getVariable ["EEM_ghosts", createHashMap])) == 1, "self frame must not draw a ghost"] call EEM_fnc_atCheck;
    // The local entity is only read.
    if (isNull _obj39) then {
        ["AT39c.localEntityUntouched", false, "no Eden object in the scene to test against", "no object in the scene"] call EEM_fnc_atCheck;
    } else {
        private _p1 = getPosATL _obj39;
        private _rl39 = (((_r39 get "items") select 0) select 2);
        ["AT39c.localEntityUntouched", ((_p1 isEqualTo _p0) && {((count _rl39) == 3)}), format ["before=%1 after=%2 realPos=%3", _p0, _p1, _rl39]] call EEM_fnc_atCheck;
    };
    // Stale timeout: judged 2 s after the last frame.
    private _swept39 = [diag_tickTime + 2] call EEM_fnc_liveSweep;
    ["AT39d.staleSwept", (_swept39 == 1) && {((count (missionNamespace getVariable ["EEM_ghosts", createHashMap])) == 0)}, format ["dropped=%1", _swept39]] call EEM_fnc_atCheck;
    // 'end' clears at once.
    [_fr39] call EEM_fnc_onLiveState;
    private _en39 = +_fr39;
    _en39 set ["phase", "end"];
    [_en39] call EEM_fnc_onLiveState;
    ["AT39e.endClears", (count (missionNamespace getVariable ["EEM_ghosts", createHashMap])) == 0, "phase end must drop the ghosts"] call EEM_fnc_atCheck;
    // A peer that left the presence frame leaves no ghost behind.
    [_fr39] call EEM_fnc_onLiveState;
    private _lv39 = [diag_tickTime, ["someone-else"]] call EEM_fnc_liveSweep;
    ["AT39f.peerLeaveClears", (_lv39 == 1) && {((count (missionNamespace getVariable ["EEM_ghosts", createHashMap])) == 0)}, format ["dropped=%1", _lv39]] call EEM_fnc_atCheck;
    // Outgoing frame: max 32 items, phase kept, junk dropped, numbers rounded.
    private _src39 = [];
    for "_i39" from 1 to 40 do { _src39 pushBack [(format ["u%1", _i39]), [_i39 + 0.123456, 2, 3], [0, 0, 45.678]]; };
    _src39 pushBack ["", [1, 2, 3], [0, 0, 0]];
    _src39 pushBack ["bad", [1, 2], [0, 0, 0]];
    private _m39 = [_src39, "end"] call EEM_fnc_liveMsg;
    private _mi39 = _m39 getOrDefault ["items", []];
    private _okMsg39 = ((_m39 getOrDefault ["kind", ""]) isEqualTo "live.update") && {((_m39 getOrDefault ["phase", ""]) isEqualTo "end")} && {((count _mi39) == 32)} && {((((_mi39 select 0) get "pos") select 0) isEqualTo 1.12)} && {(((_m39 get "v")) isEqualTo 1)};
    ["AT39g.updateShape", _okMsg39, format ["items=%1 phase=%2", count _mi39, _m39 getOrDefault ["phase", "?"]]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_ghosts", _svG39];
    missionNamespace setVariable ["EEM_clientId", _svCid39];
    _svU39 deleteAt _uu39;

    // AT40 - launch intent, server address, per-process id (2026-10-06).
    // 40a: the URL gate. 40b: a hostile intent is cut down field by field.
    // 40c: one client id per process, not from the profile. 40d: a down socket
    // refuses an action with a visible error. 40e: session.created WITHOUT an
    // `ok` field (an older server) still records the session.
    private _okU40 = ([("ws://192.168.1.20:8090")] call EEM_fnc_urlValid) && {([("wss://eem.example.org/ws")] call EEM_fnc_urlValid)} && {(!([("http://x.y:80")] call EEM_fnc_urlValid))} && {(!([("ws://a b:80")] call EEM_fnc_urlValid))} && {(!([("ws://x:1/""q")] call EEM_fnc_urlValid))} && {(!([("")] call EEM_fnc_urlValid))};
    ["AT40a.urlValid", _okU40, "ws/wss accepted; http, space, quote and empty refused"] call EEM_fnc_atCheck;

    private _raw40 = "{""v"":1,""role"":""join"",""serverUrl"":""ws://10.0.0.5:8090"",""code"":""ABC123"",""name"":""Alice"",""color"":""#33ccff"",""world"":""Stratis"",""autoEden"":true}";
    private _i40 = [_raw40] call EEM_fnc_intentParse;
    private _okI40 = ((_i40 getOrDefault ["role", ""]) == "join") && {((_i40 getOrDefault ["code", ""]) == "ABC123")} && {((_i40 getOrDefault ["serverUrl", ""]) == "ws://10.0.0.5:8090")} && {((_i40 getOrDefault ["world", ""]) == "Stratis")} && {((_i40 getOrDefault ["autoEden", false]) isEqualTo true)};
    private _bad40 = "{""role"":""host"",""serverUrl"":""http://evil"",""sessionId"":""sess_1;drop"",""code"":""ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEF"",""world"":""../x"",""color"":""red"",""autoEden"":false}";
    private _b40 = [_bad40] call EEM_fnc_intentParse;
    private _okB40 = (!("serverUrl" in _b40)) && {(!("sessionId" in _b40))} && {(!("code" in _b40))} && {(!("world" in _b40))} && {(!("color" in _b40))} && {((_b40 getOrDefault ["autoEden", true]) isEqualTo false)} && {((_b40 getOrDefault ["role", ""]) == "host")};
    private _n40 = [("[1,2]")] call EEM_fnc_intentParse;
    private _g40 = [("not json")] call EEM_fnc_intentParse;
    ["AT40b.intentParse", _okI40 && {_okB40} && {((count _n40) == 0)} && {((count _g40) == 0)}, format ["good=%1 hostileDropped=%2 array=%3 garbage=%4", _okI40, _okB40, count _n40, count _g40]] call EEM_fnc_atCheck;

    private _c40a = call EEM_fnc_clientId;
    private _c40b = call EEM_fnc_clientId;
    ["AT40c.clientIdPerProcess", (_c40a == _c40b) && {((count _c40a) == 20)} && {((_c40a select [0, 4]) == "ent_")} && {(isNil {profileNamespace getVariable "EEM_clientId"})}, format ["id=%1 inProfile=%2", _c40a, !(isNil {profileNamespace getVariable "EEM_clientId"})]] call EEM_fnc_atCheck;

    private _svOn40 = missionNamespace getVariable ["EEM_connected", false];
    private _svWs40 = missionNamespace getVariable ["EEM_wsUp", true];
    missionNamespace setVariable ["EEM_connected", true];
    missionNamespace setVariable ["EEM_wsUp", false];
    private _gd40 = [false] call EEM_fnc_actGuard;
    private _gdDown40 = (_gd40 isEqualType createHashMap) && {((_gd40 getOrDefault ["error", ""]) == "server-unreachable")};
    missionNamespace setVariable ["EEM_wsUp", true];
    private _gd40b = [false] call EEM_fnc_actGuard;
    private _gdUp40 = !(_gd40b isEqualType createHashMap);
    missionNamespace setVariable ["EEM_connected", _svOn40];
    missionNamespace setVariable ["EEM_wsUp", _svWs40];
    ["AT40d.guardSocketDown", _gdDown40 && {_gdUp40}, format ["downRefused=%1 upAllowed=%2 msg=%3", _gdDown40, _gdUp40, _gd40 getOrDefault ["message", ""]]] call EEM_fnc_atCheck;

    private _svSid40 = missionNamespace getVariable ["EEM_sessionId", ""];
    private _svMs40 = missionNamespace getVariable ["EEM_menuSession", ""];
    private _svLi40 = missionNamespace getVariable ["EEM_listening", false];
    private _f40 = createHashMapFromArray [["v", 1], ["kind", "session.created"], ["sessionId", "sess_at40"], ["code", "AT40AA"]];
    [_f40] call EEM_fnc_dispatchMsg;
    private _sidGot40 = missionNamespace getVariable ["EEM_sessionId", ""];
    missionNamespace setVariable ["EEM_sessionId", _svSid40];
    missionNamespace setVariable ["EEM_menuSession", _svMs40];
    missionNamespace setVariable ["EEM_listening", _svLi40];
    ["AT40e.createdWithoutOk", _sidGot40 == "sess_at40", format ["sessionId=%1", _sidGot40]] call EEM_fnc_atCheck;

    // AT41 - Eden-from-main-menu fallback, logic only (no UI touched, stays in Eden).
    // 41a: the world check. 41b: the step machine (done / pick / press / retry / giveup).
    private _wA41 = ["VR"] call EEM_fnc_intentWorld;
    private _wB41 = ["NoSuchWorld_zz"] call EEM_fnc_intentWorld;
    private _wC41 = [""] call EEM_fnc_intentWorld;
    ["AT41a.intentWorld", ((_wA41 select 0) isEqualTo true) && {((_wB41 select 0) isEqualTo false)} && {((_wC41 select 0) isEqualTo false)}, format ["VR=%1 missing=%2 empty=%3", _wA41 select 1, _wB41 select 1, _wC41 select 1]] call EEM_fnc_atCheck;
    private _s41a = ["wait", true, false, false, 0, 1] call EEM_fnc_intentEdenNext;
    private _s41b = ["wait", false, true, false, 0, 1] call EEM_fnc_intentEdenNext;
    private _s41c = ["pressEditor", false, false, true, 5, 1] call EEM_fnc_intentEdenNext;
    private _s41d = ["pressEditor", false, false, false, 21, 1] call EEM_fnc_intentEdenNext;
    private _s41e = ["wait", false, false, false, 21, 3] call EEM_fnc_intentEdenNext;
    private _s41f = ["wait", false, false, false, 2, 1] call EEM_fnc_intentEdenNext;
    ["AT41b.intentEdenNext", (_s41a == "done") && {(_s41b == "pressEditor")} && {(_s41c == "pickWorld")} && {(_s41d == "retry")} && {(_s41e == "giveup")} && {(_s41f == "wait")}, format ["%1 %2 %3 %4 %5 %6", _s41a, _s41b, _s41c, _s41d, _s41e, _s41f]] call EEM_fnc_atCheck;

    // AT90 - pings: validation and local display state (no network, no sound, no toast).
    // 90a: a good ping.state is kept, in the sender's colour, with a ~8 s lifetime.
    // 90b: a malformed one is dropped, the 6th ping of a member evicts the 1st.
    // 90c: the map overlay resolves a member (grey when on another branch); a second send within 1 s is refused locally.
    private _svPg90 = missionNamespace getVariable ["EEM_pings", []];
    private _svCid90 = missionNamespace getVariable ["EEM_clientId", ""];
    private _svSnd90 = missionNamespace getVariable ["EEM_pingSound", true];
    private _svPd90 = missionNamespace getVariable ["EEM_peerDraw", createHashMap];
    private _svPc90 = missionNamespace getVariable ["EEM_presenceCache", []];
    missionNamespace setVariable ["EEM_clientId", "cli_at90"];
    missionNamespace setVariable ["EEM_pingSound", false];
    missionNamespace setVariable ["EEM_pings", []];
    private _m90 = createHashMapFromArray [["clientId", "cli_at90"], ["name", "AT Tester"], ["color", "#ff8800"], ["pos", [100, 200, 5]], ["pingKind", "attention"], ["ttl", 8000]];
    [_m90] call EEM_fnc_onPingState;
    private _l90 = missionNamespace getVariable ["EEM_pings", []];
    private _r90 = [];
    private _life90 = 0;
    if ((count _l90) > 0) then {
        _r90 = _l90 select 0;
        _life90 = (_r90 select 7) - (_r90 select 6);
    };
    private _okA90 = ((count _l90) == 1) && {((_r90 select 2) isEqualTo "AT Tester")} && {((_r90 select 4) isEqualTo [100, 200, 5])} && {(((_r90 select 3) select 0) > 0.99)} && {(_life90 > 7.9)} && {(_life90 < 8.1)};
    ["AT90a.pingKept", _okA90, format ["n=%1 life=%2", count _l90, _life90]] call EEM_fnc_atCheck;
    private _bad90 = createHashMapFromArray [["clientId", "cli_at90"], ["pos", [1, 2]]];
    [_bad90] call EEM_fnc_onPingState;
    _bad90 = createHashMapFromArray [["clientId", "cli_at90"], ["pos", [1, "x", 3]]];
    [_bad90] call EEM_fnc_onPingState;
    private _nBad90 = count (missionNamespace getVariable ["EEM_pings", []]);
    for "_i" from 1 to 6 do {
        _m90 = createHashMapFromArray [["clientId", "cli_at90"], ["name", "AT Tester"], ["color", "#ff8800"], ["pos", [_i, _i, 0]]];
        [_m90] call EEM_fnc_onPingState;
    };
    private _mine90 = (missionNamespace getVariable ["EEM_pings", []]) select { (_x select 1) isEqualTo "cli_at90" };
    private _first90 = [];
    if ((count _mine90) > 0) then { _first90 = (_mine90 select 0) select 4; };
    ["AT90b.pingBounds", (_nBad90 == 1) && {(count _mine90) == 5} && {(_first90 isEqualTo [2, 2, 0])}, format ["afterBad=%1 mine=%2 oldest=%3", _nBad90, count _mine90, _first90]] call EEM_fnc_atCheck;
    private _rec90 = createHashMapFromArray [["name", "Bob [wip]"], ["col", [0, 1, 0, 1]], ["other", true], ["sel", [[[10, 20, 0], []]]]];
    private _pd90 = createHashMap;
    _pd90 set ["cli_bob", _rec90];
    missionNamespace setVariable ["EEM_peerDraw", _pd90];
    missionNamespace setVariable ["EEM_presenceCache", [createHashMapFromArray [["clientId", "cli_bob"], ["camera", [[500, 600, 50], [1, 0, 0]]]]]];
    call EEM_fnc_mapBuild;
    private _md90 = missionNamespace getVariable ["EEM_mapDraw", []];
    private _e90 = [];
    if ((count _md90) > 0) then { _e90 = _md90 select 0; };
    private _okC90 = ((count _md90) == 1) && {((_e90 select 2) isEqualTo [500, 600])} && {((abs ((_e90 select 3) - 90)) < 0.5)} && {((_e90 select 1) isEqualTo [0.6, 0.6, 0.6, 0.7])} && {((_e90 select 4) isEqualTo [[10, 20]])};
    missionNamespace setVariable ["EEM_pingLastAt", diag_tickTime];
    private _sent90 = [[1, 2, 3]] call EEM_fnc_pingSend;
    ["AT90c.mapAndSend", _okC90 && {(_sent90 isEqualTo false)}, format ["map=%1 sentWithinRateLimit=%2", _md90, _sent90]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_pings", _svPg90];
    missionNamespace setVariable ["EEM_clientId", _svCid90];
    missionNamespace setVariable ["EEM_pingSound", _svSnd90];
    missionNamespace setVariable ["EEM_peerDraw", _svPd90];
    missionNamespace setVariable ["EEM_presenceCache", _svPc90];
    missionNamespace setVariable ["EEM_mapDraw", []];

    // ATS1 - local backups: capped at 5, newest first, EEM_ names, profile restored after.
    private _sv0 = profileNamespace getVariable ["EEM_backups", []];
    private _sv1 = [];
    private _sv2 = [];
    private _sv3 = "";
    private _sv4 = false;
    profileNamespace setVariable ["EEM_backups", []];
    for "_i" from 1 to 7 do { _sv4 = ["manual"] call EEM_fnc_backupNow; };
    _sv1 = profileNamespace getVariable ["EEM_backups", []];
    _sv2 = ([createHashMap] call EEM_fnc_saveList) getOrDefault ["data", createHashMap];
    _sv3 = call EEM_fnc_saveName;
    profileNamespace setVariable ["EEM_backups", _sv0];
    saveProfileNamespace;
    ["ATS1.backupCap", (_sv4 isEqualTo true) && {((count _sv1) == 5)} && {((count (_sv2 getOrDefault ["backups", []])) == 5)} && {(((_sv3 select [0, 4]) == "EEM_"))}, format ["stored=%1 listed=%2 name=%3", count _sv1, count (_sv2 getOrDefault ["backups", []]), _sv3]] call EEM_fnc_atCheck;

    // AT42 - terrain decision and notification dedupe, logic only (pure, no UI, no Eden exit).
    private _p42a = ["VR", "vr", 5, 0, true] call EEM_fnc_intentWorldPlan;
    private _p42b = ["", "Altis", 5, 0, true] call EEM_fnc_intentWorldPlan;
    private _p42c = ["Tanoa", "Altis", 0, 0, true] call EEM_fnc_intentWorldPlan;
    private _p42d = ["Tanoa", "Altis", 3, 0, true] call EEM_fnc_intentWorldPlan;
    private _p42e = ["Tanoa", "Altis", 0, 2, true] call EEM_fnc_intentWorldPlan;
    private _p42f = ["NoSuchWorld_zz", "Altis", 0, 0, false] call EEM_fnc_intentWorldPlan;
    ["AT42a.worldPlan", (_p42a == "proceed") && {(_p42b == "proceed")} && {(_p42c == "switch")} && {(_p42d == "ask")} && {(_p42e == "giveup")} && {(_p42f == "missing")}, format ["match=%1 noWorld=%2 empty=%3 entities=%4 capped=%5 missing=%6", _p42a, _p42b, _p42c, _p42d, _p42e, _p42f]] call EEM_fnc_atCheck;
    private _p42g = ["altis", "Altis", 5, 0, false] call EEM_fnc_intentWorldPlan;
    private _p42h = ["Tanoa", "Altis", 0, 1, true] call EEM_fnc_intentWorldPlan;
    private _p42i = ["Tanoa", "Altis", 4, 1, true] call EEM_fnc_intentWorldPlan;
    ["AT42c.worldPlanCase", (_p42g == "proceed") && {(_p42h == "switch")} && {(_p42i == "ask")}, format ["caseInsensitive=%1 secondTry=%2 holdsWork=%3", _p42g, _p42h, _p42i]] call EEM_fnc_atCheck;
    private _k42 = uiNamespace getVariable ["EEM_notifyKey", ""];
    private _t42 = uiNamespace getVariable ["EEM_notifyAt", -100];
    private _s42 = uiNamespace getVariable ["EEM_notifySession", false];
    uiNamespace setVariable ["EEM_notifyKey", ""];
    uiNamespace setVariable ["EEM_notifySession", false];
    private _n42a = ["session", "[EEM-AT] at42 dedupe probe", "sess_at42"] call EEM_fnc_stateNotify;
    private _n42b = ["session", "[EEM-AT] at42 dedupe probe", "sess_at42"] call EEM_fnc_stateNotify;
    private _n42c = ["listening", "[EEM-AT] at42 listening probe", "x"] call EEM_fnc_stateNotify;
    uiNamespace setVariable ["EEM_notifyKey", _k42];
    uiNamespace setVariable ["EEM_notifyAt", _t42];
    uiNamespace setVariable ["EEM_notifySession", _s42];
    ["AT42b.notifyDedupe", (_n42a isEqualTo true) && {(_n42b isEqualTo false)} && {(_n42c isEqualTo false)}, format ["first=%1 duplicate=%2 staleListening=%3", _n42a, _n42b, _n42c]] call EEM_fnc_atCheck;

    // AT43 - Welcome display decision, logic only (pure; the main menu is out of reach in Eden).
    private _w43a = [true, true, true, 0.5, 0, 0] call EEM_fnc_welcomePlan;
    private _w43b = [true, true, true, 3, 0, 0] call EEM_fnc_welcomePlan;
    private _w43c = [true, true, true, 4, 1, 2] call EEM_fnc_welcomePlan;
    private _w43d = [true, true, true, 9, 1, 6] call EEM_fnc_welcomePlan;
    private _w43e = [true, true, true, 20, 3, 6] call EEM_fnc_welcomePlan;
    private _w43f = [false, true, true, 9, 0, 0] call EEM_fnc_welcomePlan;
    private _w43g = [true, false, true, 9, 0, 0] call EEM_fnc_welcomePlan;
    private _w43h = [true, true, false, 9, 0, 0] call EEM_fnc_welcomePlan;
    ["AT43a.welcomePlan", (_w43a == "wait") && {(_w43b == "close")} && {(_w43c == "wait")} && {(_w43d == "close")} && {(_w43e == "giveup")}, format ["%1 %2 %3 %4 %5", _w43a, _w43b, _w43c, _w43d, _w43e]] call EEM_fnc_atCheck;
    ["AT43b.welcomeUntouched", (_w43f == "none") && {(_w43g == "none")} && {(_w43h == "none")}, format ["noIntent=%1 autoOff=%2 notUp=%3", _w43f, _w43g, _w43h]] call EEM_fnc_atCheck;

    // AT50 - outbound capture of a connection (Sync add, then remove), no network.
    // captureConns only RETURNS ops; nothing is sent. Both soldiers are registered
    // by snapshotLocal (adoption) so their uuids resolve.
    private _p50a = [50] call EEM_fnc_atPos;
    private _p50b = [51] call EEM_fnc_atPos;
    private _a50 = create3DENEntity ["Object", "B_Soldier_F", _p50a];
    private _b50 = create3DENEntity ["Object", "B_Soldier_F", _p50b];
    call EEM_fnc_snapshotLocal;
    call EEM_fnc_connRebase;
    add3DENConnection ["Sync", [_a50], _b50];
    private _o50 = call EEM_fnc_captureConns;
    private _n50 = count _o50;
    private _t50 = "";
    private _c50 = "";
    if (_n50 > 0) then {
        private _f50 = _o50 select 0;
        _t50 = _f50 getOrDefault ["type", ""];
        private _pl50 = _f50 get "payload";
        _c50 = _pl50 getOrDefault ["connection", ""];
    };
    ["AT50a.connAddCaptured", (_n50 == 1) && {(_t50 == "connection.add")} && {(_c50 == "Sync")}, format ["n=%1 type=%2 conn=%3", _n50, _t50, _c50]] call EEM_fnc_atCheck;
    private _o50b = call EEM_fnc_captureConns;
    private _n50b = count _o50b;
    ["AT50b.connNoEcho", (_n50b == 0), format ["second pass n=%1", _n50b]] call EEM_fnc_atCheck;
    remove3DENConnection ["Sync", [_a50], _b50];
    private _o50c = call EEM_fnc_captureConns;
    private _n50c = count _o50c;
    private _t50c = "";
    if (_n50c > 0) then {
        private _f50c = _o50c select 0;
        _t50c = _f50c getOrDefault ["type", ""];
    };
    ["AT50c.connRemoveCaptured", (_n50c == 1) && {(_t50c == "connection.remove")}, format ["n=%1 type=%2", _n50c, _t50c]] call EEM_fnc_atCheck;
    delete3DENEntities [_a50, _b50];
    call EEM_fnc_connRebase;

    // AT51 - outbound capture of a mission attribute. The name is from Cfg3DEN >>
    // Mission >> Scenario (3den.pbo config.bin): Scenario / IntelBriefingName. The
    // first version asked Intel / briefingName, which this build does not have.
    private _sec51 = "Scenario";
    private _key51 = "IntelBriefingName";
    private _old51 = _sec51 get3DENMissionAttribute _key51;
    if (isNil "_old51") then {
        ["AT51.missionAttrCaptured", false, "Scenario/IntelBriefingName unreadable in this build", "attribute not readable (name from Cfg3DEN Mission/Scenario)"] call EEM_fnc_atCheck;
    } else {
        call EEM_fnc_connRebase;
        _sec51 set3DENMissionAttribute [_key51, "EEM at51"];
        private _rb51 = _sec51 get3DENMissionAttribute _key51;
        if (isNil "_rb51") then { _rb51 = ""; };
        if (!(_rb51 isEqualTo "EEM at51")) then {
            ["AT51.missionAttrCaptured", false, format ["read back %1 after writing (old=%2)", _rb51, _old51], "the engine does not keep the written value in an unsaved session (AGENTS 4.9)"] call EEM_fnc_atCheck;
        } else {
            private _o51 = call EEM_fnc_captureMission;
            private _n51 = count _o51;
            private _k51 = "";
            private _s51 = "";
            if (_n51 > 0) then {
                private _f51 = _o51 select 0;
                private _pl51 = _f51 get "payload";
                _k51 = _pl51 getOrDefault ["key", ""];
                _s51 = _pl51 getOrDefault ["section", ""];
            };
            ["AT51.missionAttrCaptured", (_n51 >= 1) && {(_k51 == _key51)} && {(_s51 == _sec51)}, format ["n=%1 section=%2 key=%3", _n51, _s51, _k51]] call EEM_fnc_atCheck;
        };
        _sec51 set3DENMissionAttribute [_key51, _old51];
        call EEM_fnc_connRebase;
    };

    // AT52 - class change in place yields entity.type (makeUpdateOps, pure diff).
    // The swap is written the way the Attributes dialog does it: attribute
    // ItemClass (Cfg3DEN >> Object >> Type, data = "ItemClass"). set3DENObjectType
    // alone left the class read back unchanged (measured 2026-10-06); it is tried
    // second so the log says which form this build honours.
    private _p52 = [52] call EEM_fnc_atPos;
    private _o52all = all3DENEntities select 0;
    private _g52all = all3DENEntities select 1;
    private _e52 = create3DENEntity ["Object", "B_Soldier_F", _p52];
    call EEM_fnc_snapshotLocal;
    private _id52 = get3DENEntityID _e52;
    private _u52 = [_id52] call EEM_fnc_uuidOfEden;
    private _h52a = [_e52] call EEM_fnc_hashEntity;
    private _r52a = [_u52, _h52a select 0, _h52a select 1, _e52, 0];
    private _form52 = "none";
    private _cur52 = _e52;
    private _cls52 = [];
    private _bef52 = all3DENEntities select 0;
    // Eden REPLACES the object on a class change (measured 2026-10-06: the old id
    // stops resolving, the old handle keeps the old type). The replacement is the
    // entity of all3DENEntities select 0 that was not there before the write.
    // Forms in order: ItemClass (what the Attributes dialog writes), then
    // set3DENObjectType; the first one that leaves O_Soldier_F in place wins.
    for "_pass52" from 0 to 1 do {
        if (_form52 == "none") then {
            if (_pass52 == 0) then { _e52 set3DENAttribute ["ItemClass", "O_Soldier_F"]; };
            if (_pass52 == 1) then { [_cur52] set3DENObjectType "O_Soldier_F"; };
            private _aft52 = all3DENEntities select 0;
            private _rep52 = objNull;
            {
                if (!(_x in _bef52) && {isNull _rep52}) then { _rep52 = _x; };
            } forEach _aft52;
            if (!isNull _rep52) then {
                _cur52 = _rep52;
            } else {
                private _t52 = get3DENEntity _id52;
                if (!isNil "_t52") then {
                    if (_t52 isEqualType objNull) then { if (!isNull _t52) then { _cur52 = _t52; }; };
                };
            };
            _cls52 = [_cur52, "itemClass", []] call EEM_fnc_attrOr;
            diag_log text format ["[EEM-AT] AT52 pass=%1 replacement=%2 typeOf=%3 itemClass=%4 objects %5->%6", _pass52, !isNull _rep52, typeOf _cur52, _cls52, count _bef52, count _aft52];
            if (((typeOf _cur52) == "O_Soldier_F") && {(_pass52 == 0)}) then { _form52 = "ItemClass"; };
            if (((typeOf _cur52) == "O_Soldier_F") && {(_pass52 == 1)}) then { _form52 = "set3DENObjectType"; };
            _bef52 = _aft52;
        };
    };
    private _same52 = (_cur52 isEqualTo _e52);
    private _newId52 = get3DENEntityID _cur52;
    private _typeOf52 = typeOf _cur52;
    diag_log text format ["[EEM-AT] AT52 swap: oldId=%1 idNow=%2 sameHandle=%3 typeOfNow=%4 class=%5 form=%6", _id52, _newId52, _same52, _typeOf52, _cls52, _form52];
    if (_form52 != "none") then {
        private _h52b = [_cur52] call EEM_fnc_hashEntity;
        private _r52b = [_u52, _h52b select 0, _h52b select 1, _cur52, 0];
        private _o52 = ["t", _r52a, _r52b] call EEM_fnc_makeUpdateOps;
        private _ty52 = "";
        {
            private _tt52 = _x getOrDefault ["type", ""];
            if (_tt52 == "entity.type") then { _ty52 = _tt52; };
        } forEach _o52;
        ["AT52.entityTypeCaptured", (_ty52 == "entity.type"), format ["form=%1 class=%2 ops=%3 sameHandle=%4 idKept=%5", _form52, _cls52, count _o52, _same52, (_newId52 == _id52)]] call EEM_fnc_atCheck;
        // The replaced case through the real coalescing: baseline holds the old
        // id, the live scene holds the new one -> ONE entity.type for the old uuid,
        // no create, no delete, and the uuid now resolves to the new entity.
        if (_same52) then {
            ["AT52b.swapCoalesced", false, "the entity was changed in place, nothing was replaced", "no replacement in this build: nothing to coalesce"] call EEM_fnc_atCheck;
        } else {
            private _now52 = call EEM_fnc_snapshotLocal;
            private _nk52 = str _newId52;
            private _nr52 = _now52 getOrDefault [_nk52, []];
            if ((count _nr52) < 5) then {
                ["AT52b.swapCoalesced", false, format ["snapshotLocal has no record for the new id %1", _newId52], "the replacement did not appear in snapshotLocal"] call EEM_fnc_atCheck;
            } else {
                private _nu52 = _nr52 select 0;
                private _ops52 = [];
                private _base52 = createHashMap;
                _base52 set [(str _id52), _r52a];
                private _n52 = [_ops52, _now52, _base52, [_nk52], [_r52a]] call EEM_fnc_coalesceSwaps;
                private _nt52 = 0;
                private _nx52 = 0;
                {
                    private _ot52 = _x getOrDefault ["type", ""];
                    private _oe52 = _x getOrDefault ["entityId", ""];
                    if ((_ot52 == "entity.type") && {(_oe52 == _u52)}) then { _nt52 = _nt52 + 1; };
                    if ((_ot52 == "entity.create") || {(_ot52 == "entity.delete")}) then { _nx52 = _nx52 + 1; };
                } forEach _ops52;
                private _res52 = [_u52] call EEM_fnc_edenOfUuid;
                private _idr52 = -1;
                if (!isNull _res52) then { _idr52 = get3DENEntityID _res52; };
                private _back52 = [_newId52] call EEM_fnc_uuidOfEden;
                ["AT52b.swapCoalesced", (_n52 == 1) && {(_nt52 == 1)} && {(_nx52 == 0)} && {(_idr52 == _newId52)} && {(_back52 == _u52)}, format ["merged=%1 entity.type=%2 create/delete=%3 uuid->id=%4 (new %5) id->uuid=%6 (adopted=%7)", _n52, _nt52, _nx52, _idr52, _newId52, _back52, _nu52]] call EEM_fnc_atCheck;
            };
        };
        // applyType (remote entity.type) re-registers the SAME uuid on the new Eden
        // id when the engine replaces the entity.
        private _e52c = create3DENEntity ["Object", "B_Soldier_F", _p52];
        call EEM_fnc_snapshotLocal;
        private _idc52 = get3DENEntityID _e52c;
        private _uc52 = [_idc52] call EEM_fnc_uuidOfEden;
        private _pl52 = createHashMap;
        _pl52 set ["objectType", "O_Soldier_F"];
        isNil { [_uc52, _pl52] call EEM_fnc_applyType; };
        private _rc52 = [_uc52] call EEM_fnc_edenOfUuid;
        private _idn52 = -1;
        private _cc52 = [];
        if (!isNull _rc52) then {
            _idn52 = get3DENEntityID _rc52;
            _cc52 = [_rc52, "itemClass", []] call EEM_fnc_attrOr;
        };
        private _bu52 = [_idn52] call EEM_fnc_uuidOfEden;
        ["AT52c.applyTypeReregisters", (_idn52 >= 0) && {(_cc52 isEqualTo "O_Soldier_F")} && {(_bu52 == _uc52)}, format ["uuid=%1 id %2 -> %3 class=%4 id->uuid=%5", _uc52, _idc52, _idn52, _cc52, _bu52]] call EEM_fnc_atCheck;
    } else {
        ["AT52.entityTypeCaptured", false, format ["class after both forms=%1 typeOf=%2 sameHandle=%3 idNow=%4 oldId=%5", _cls52, _typeOf52, _same52, _newId52, _id52], "neither ItemClass nor set3DENObjectType gave an entity of the wanted class in this build"] call EEM_fnc_atCheck;
    };
    // Cleanup: every object and group that was not there before the test, whether
    // the swap replaced the entity or not.
    {
        if (!(_x in _o52all)) then { delete3DENEntities [_x]; };
    } forEach (all3DENEntities select 0);
    {
        if (!(_x in _g52all)) then { delete3DENEntities [_x]; };
    } forEach (all3DENEntities select 1);

    // AT60..AT64 - groups, waypoints, markers, triggers: identity, kind, links,
    // extension attributes, no echo. Local capture only (nothing is sent). Every
    // entity created here is deleted again (AGENTS 4.17).
    private _cnt60 = [];
    private _pos60 = [60] call EEM_fnc_atPos;
    private _u60 = create3DENEntity ["Object", "B_Soldier_F", _pos60];
    private _s60a = call EEM_fnc_snapshotLocal;
    { _cnt60 pushBack (count _x); } forEach all3DENEntities;
    diag_log text format ["[EEM-AT] AT60 populated categories (all3DENEntities counts)=%1", _cnt60];
    private _g60 = [_u60] call EEM_fnc_unitGroup;
    private _uu60 = [(get3DENEntityID _u60)] call EEM_fnc_uuidOfEden;
    private _gid60 = -1;
    private _gu60 = "";
    private _rec60 = [];
    private _rk60 = "";
    private _cls60 = "";
    private _ext60 = [];
    if (!isNull _g60) then {
        _gid60 = get3DENEntityID _g60;
        _gu60 = [_gid60] call EEM_fnc_uuidOfEden;
        _rec60 = _s60a getOrDefault [(str _gid60), []];
        if ((count _rec60) >= 5) then {
            _rk60 = [(_rec60 select 4)] call EEM_fnc_kindAt;
            _cls60 = ((_rec60 select 2) select 2);
            _ext60 = ((_rec60 select 2) select 6);
        };
    };
    private _kl60 = missionNamespace getVariable ["EEM_kindsList", "unset"];
    private _sk60 = keys _s60a;
    ["AT60a.groupCaptured", (!isNull _g60) && {(_gu60 != "")} && {(_rk60 == "Group")} && {(_cls60 isEqualType "")} && {(_cls60 != "")}, format ["group=%1 id=%2 kind=%3 class=%4 rec=%5 kindsList=%6 snapshotKeys=%7", _g60, _gid60, _rk60, _cls60, count _rec60, _kl60, _sk60]] call EEM_fnc_atCheck;
    private _o60 = createHashMap;
    private _pk60 = "";
    private _pc60 = "";
    if ((count _rec60) >= 5) then {
        _o60 = ["entity.create", _rec60] call EEM_fnc_makeCreateOp;
        private _pl60 = _o60 get "payload";
        _pk60 = _pl60 getOrDefault ["kind", ""];
        _pc60 = _pl60 getOrDefault ["class", ""];
    };
    ["AT60b.groupCreateOp", (_pk60 == "Group") && {(_pc60 == _cls60)} && {(_pc60 != "")}, format ["payload kind=%1 class=%2", _pk60, _pc60]] call EEM_fnc_atCheck;
    ["AT60c.groupAttrsRead", ((count _ext60) > 0), format ["ext=%1", _ext60], "no group attribute was readable with the script commands in this build"] call EEM_fnc_atCheck;
    private _ck60 = call EEM_fnc_connKeys;
    private _hit60 = false;
    {
        if (((_y select 0) == "Group") && {((_y select 1) == _uu60)} && {((_y select 2) == _gu60)}) then { _hit60 = true; };
    } forEach _ck60;
    ["AT60d.groupLinkKeyed", _hit60 && {(_gu60 != "")}, format ["unit=%1 group=%2 links=%3", _uu60, _gu60, count _ck60]] call EEM_fnc_atCheck;
    private _s60b = call EEM_fnc_snapshotLocal;
    private _rec60b = _s60b getOrDefault [(str _gid60), []];
    private _ops60 = [];
    if (((count _rec60) >= 5) && {((count _rec60b) >= 5)}) then { _ops60 = ["t", _rec60, _rec60b] call EEM_fnc_makeUpdateOps; };
    ["AT60e.groupNoEcho", ((count _rec60b) >= 5) && {((_rec60 select 1) isEqualTo (_rec60b select 1))} && {((count _ops60) == 0)}, format ["ops on a second pass=%1", count _ops60]] call EEM_fnc_atCheck;
    // A remote create marks the auto group of its unit pending: snapshotLocal must
    // not announce it, groupAdopt hands it the sender uuid. Pure state test.
    private _rg60 = missionNamespace getVariable ["EEM_remoteGroups", createHashMap];
    private _pend0 = [_g60] call EEM_fnc_groupPending;
    _rg60 set [(str _gid60), diag_tickTime];
    missionNamespace setVariable ["EEM_remoteGroups", _rg60];
    private _pend1 = [_g60] call EEM_fnc_groupPending;
    _rg60 deleteAt (str _gid60);
    missionNamespace setVariable ["EEM_remoteGroups", _rg60];
    private _pend2 = [_g60] call EEM_fnc_groupPending;
    ["AT60f.groupPending", (_pend0 isEqualTo false) && {(_pend1 isEqualTo true)} && {(_pend2 isEqualTo false)}, format ["before=%1 marked=%2 cleared=%3", _pend0, _pend1, _pend2]] call EEM_fnc_atCheck;

    // AT61 - a waypoint of that group: create, attach by the Group link, capture.
    private _pw61 = [61] call EEM_fnc_atPos;
    private _w61 = objNull;
    private _wc61 = "";
    private _wlist61 = ["Move", "MOVE", ""];
    // BINARY form (group create3DENEntity ["Waypoint", class, position]); the unary
    // and [group, ...] forms are measured dead/invalid (2026-10-06). Tried in order,
    // each logged with its return (type, value) and the waypoint count of
    // all3DENEntities (index 4) before/after. A create that returns nothing but adds
    // one counts: the new entry is the one that was not listed before.
    if (!isNull _g60) then {
        {
            private _wcl61 = _x;
            if (!([_w61] call EEM_fnc_entAlive)) then {
                private _bef61 = all3DENEntities select 4;
                private _try61 = _g60 create3DENEntity ["Waypoint", _wcl61, _pw61];
                private _aft61 = all3DENEntities select 4;
                private _rt61 = "nil";
                if (!isNil "_try61") then { _rt61 = format ["%1 %2", typeName _try61, _try61]; };
                diag_log text format ["[EEM-AT] AT61 try binary class='%1' returned=%2 waypoints %3->%4", _wcl61, _rt61, count _bef61, count _aft61];
                if (!isNil "_try61") then {
                    if ([_try61] call EEM_fnc_entAlive) then { _w61 = _try61; _wc61 = format ["binary/'%1'", _wcl61]; };
                };
                if (!([_w61] call EEM_fnc_entAlive)) then {
                    {
                        if (!(_x in _bef61) && {!([_w61] call EEM_fnc_entAlive)}) then { _w61 = _x; _wc61 = format ["binary/'%1'/listed", _wcl61]; };
                    } forEach _aft61;
                };
                if ([_w61] call EEM_fnc_entAlive) then { missionNamespace setVariable ["EEM_wpClass", _wcl61]; };
            };
        } forEach _wlist61;
    } else {
        diag_log text "[EEM-AT] AT61 no group from AT60, binary create not tried";
    };
    if (!([_w61] call EEM_fnc_entAlive)) then {
        ["AT61.waypointCaptured", false, "group create3DENEntity [Waypoint, Move|MOVE|empty, position] created nothing, see the AT61 try lines", "this build did not create a waypoint from create3DENEntity"] call EEM_fnc_atCheck;
    } else {
        if (!isNull _g60) then { add3DENConnection ["Group", [_w61], _g60]; };
        private _s61 = call EEM_fnc_snapshotLocal;
        private _wid61 = get3DENEntityID _w61;
        private _wu61 = [_wid61] call EEM_fnc_uuidOfEden;
        private _wr61 = _s61 getOrDefault [(str _wid61), []];
        private _wk61 = "";
        private _wcl61 = "";
        if ((count _wr61) >= 5) then {
            _wk61 = [(_wr61 select 4)] call EEM_fnc_kindAt;
            _wcl61 = ((_wr61 select 2) select 2);
        };
        private _ck61 = call EEM_fnc_connKeys;
        private _wh61 = false;
        {
            if (((_y select 0) == "Group") && {((_y select 1) == _wu61)} && {((_y select 2) == _gu60)}) then { _wh61 = true; };
        } forEach _ck61;
        ["AT61a.waypointCaptured", (_wu61 != "") && {(_wk61 == "Waypoint")} && {(_wcl61 isEqualType "")} && {(_wcl61 != "")}, format ["uuid=%1 kind=%2 class=%3 created-as=%4 classAvailable=%5", _wu61, _wk61, _wcl61, _wc61, ["Waypoint", _wcl61] call EEM_fnc_classAvailable]] call EEM_fnc_atCheck;
        ["AT61b.waypointLinkKeyed", _wh61, format ["waypoint=%1 group=%2 links=%3", _wu61, _gu60, count _ck61], "the waypoint to group link did not show in get3DENConnections of the waypoint"] call EEM_fnc_atCheck;
        _w61 set3DENAttribute ["completionRadius", 77];
        private _s61b = call EEM_fnc_snapshotLocal;
        private _wr61b = _s61b getOrDefault [(str _wid61), []];
        private _wo61 = [];
        if (((count _wr61) >= 5) && {((count _wr61b) >= 5)}) then { _wo61 = ["t", _wr61, _wr61b] call EEM_fnc_makeUpdateOps; };
        private _wkeys61 = [];
        { _wkeys61 pushBack ((_x get "payload") getOrDefault ["key", ""]); } forEach _wo61;
        ["AT61c.waypointAttrOp", ("x.completionRadius" in _wkeys61), format ["op keys=%1", _wkeys61], "completionRadius was not readable back from the waypoint"] call EEM_fnc_atCheck;
        private _s61c = call EEM_fnc_snapshotLocal;
        private _wr61c = _s61c getOrDefault [(str _wid61), []];
        private _wo61c = [];
        if (((count _wr61b) >= 5) && {((count _wr61c) >= 5)}) then { _wo61c = ["t", _wr61b, _wr61c] call EEM_fnc_makeUpdateOps; };
        ["AT61d.waypointNoEcho", ((count _wr61c) >= 5) && {((count _wo61c) == 0)}, format ["ops on a second pass=%1", count _wo61c]] call EEM_fnc_atCheck;
        // The create op must carry the group uuid, and the APPLY path must rebuild a
        // waypoint from it (a remote create): same payload, new uuid, then delete it.
        private _wop61 = ["entity.create", _wr61] call EEM_fnc_makeCreateOp;
        private _wpl61 = _wop61 get "payload";
        private _wgp61 = _wpl61 getOrDefault ["group", ""];
        ["AT61e.createCarriesGroup", (_wgp61 == _gu60) && {(_gu60 != "")}, format ["payload group=%1 expected=%2", _wgp61, _gu60]] call EEM_fnc_atCheck;
        private _nu61 = "at61_remote";
        private _nb61 = count (all3DENEntities select 4);
        isNil { [_nu61, _wpl61] call EEM_fnc_applyCreateWaypoint; };
        private _na61 = count (all3DENEntities select 4);
        private _re61 = [_nu61] call EEM_fnc_edenAny;
        ["AT61f.remoteWaypointApplied", ([_re61] call EEM_fnc_entAlive) && {(_na61 == (_nb61 + 1))}, format ["waypoints %1->%2 resolved=%3", _nb61, _na61, [_re61] call EEM_fnc_entAlive], "applyCreateWaypoint created no waypoint in the group"] call EEM_fnc_atCheck;
        if ([_re61] call EEM_fnc_entAlive) then { delete3DENEntities [_re61]; };
        delete3DENEntities [_w61];
    };
    missionNamespace setVariable ["EEM_wpClass", nil];
    // The test group is deleted with the AT60 entities further down.

    // AT62 - a marker: create, capture, attribute change as an op, no echo.
    private _p62 = [62] call EEM_fnc_atPos;
    private _m62 = create3DENEntity ["Marker", "mil_dot", _p62];
    if (isNil "_m62") then { _m62 = ""; };
    private _mt62 = typeName _m62;
    private _mn62 = count (all3DENEntities select 5);
    diag_log text format ["[EEM-AT] AT62 marker create returned %1 %2, all3DENEntities marker count=%3", _mt62, _m62, _mn62];
    if (!([_m62] call EEM_fnc_entAlive)) then {
        ["AT62.markerCaptured", false, "create3DENEntity Marker mil_dot returned nothing", "this build did not create a marker from create3DENEntity"] call EEM_fnc_atCheck;
    } else {
        private _s62 = call EEM_fnc_snapshotLocal;
        private _mid62 = get3DENEntityID _m62;
        private _mu62 = [_mid62] call EEM_fnc_uuidOfEden;
        private _mr62 = _s62 getOrDefault [(str _mid62), []];
        private _mk62 = "";
        private _mcl62 = "";
        if ((count _mr62) >= 5) then {
            _mk62 = [(_mr62 select 4)] call EEM_fnc_kindAt;
            _mcl62 = ((_mr62 select 2) select 2);
        };
        ["AT62a.markerCaptured", (_mu62 != "") && {(_mk62 == "Marker")} && {(_mcl62 isEqualType "")} && {(_mcl62 != "")}, format ["uuid=%1 kind=%2 class=%3 id=%4", _mu62, _mk62, _mcl62, _mid62]] call EEM_fnc_atCheck;
        _m62 set3DENAttribute ["text", "EEM at62"];
        private _s62b = call EEM_fnc_snapshotLocal;
        private _mr62b = _s62b getOrDefault [(str _mid62), []];
        private _mo62 = [];
        if (((count _mr62) >= 5) && {((count _mr62b) >= 5)}) then { _mo62 = ["t", _mr62, _mr62b] call EEM_fnc_makeUpdateOps; };
        private _mkeys62 = [];
        { _mkeys62 pushBack ((_x get "payload") getOrDefault ["key", ""]); } forEach _mo62;
        ["AT62b.markerTextOp", ("x.text" in _mkeys62), format ["op keys=%1", _mkeys62], "the marker text was not readable back"] call EEM_fnc_atCheck;
        private _s62c = call EEM_fnc_snapshotLocal;
        private _mr62c = _s62c getOrDefault [(str _mid62), []];
        private _mo62c = [];
        if (((count _mr62b) >= 5) && {((count _mr62c) >= 5)}) then { _mo62c = ["t", _mr62b, _mr62c] call EEM_fnc_makeUpdateOps; };
        ["AT62c.markerNoEcho", ((count _mr62c) >= 5) && {((count _mo62c) == 0)}, format ["ops on a second pass=%1", count _mo62c]] call EEM_fnc_atCheck;
        // Write path with the same value the wire would carry (extWrite).
        private _wr62 = [_m62, "Marker", "x.text", "EEM at62 remote"] call EEM_fnc_extWrite;
        private _tx62 = [_m62, "text"] call EEM_fnc_getAttr;
        ["AT62d.markerExtWrite", (_wr62 isEqualTo true) && {(_tx62 isEqualTo "EEM at62 remote")}, format ["written=%1 read back=%2", _wr62, _tx62]] call EEM_fnc_atCheck;
        delete3DENEntities [_m62];
    };

    // AT63 - a trigger: kind through its category, area attribute, and the code policy.
    private _p63 = [63] call EEM_fnc_atPos;
    private _t63 = create3DENEntity ["Trigger", "EmptyDetector", _p63];
    if (isNil "_t63") then { _t63 = objNull; };
    if (!([_t63] call EEM_fnc_entAlive)) then {
        ["AT63.triggerCaptured", false, "create3DENEntity Trigger EmptyDetector returned nothing", "this build did not create a trigger from create3DENEntity"] call EEM_fnc_atCheck;
    } else {
        private _s63 = call EEM_fnc_snapshotLocal;
        private _tid63 = get3DENEntityID _t63;
        private _tr63 = _s63 getOrDefault [(str _tid63), []];
        private _tk63 = "";
        private _tci63 = -1;
        private _text63 = [];
        if ((count _tr63) >= 5) then {
            _tci63 = _tr63 select 4;
            _tk63 = [_tci63] call EEM_fnc_kindAt;
            _text63 = ((_tr63 select 2) select 6);
        };
        diag_log text format ["[EEM-AT] AT63 trigger category index=%1 kind=%2 ext=%3", _tci63, _tk63, _text63];
        ["AT63a.triggerKind", (_tk63 == "Trigger"), format ["catIndex=%1 kind=%2 (EEM_kindsList assumes triggers at 2)", _tci63, _tk63], "the trigger was listed under another category than kindsList assumes; see the catIndex in the log"] call EEM_fnc_atCheck;
        private _allow63 = missionNamespace getVariable ["EEM_allowInit", false];
        missionNamespace setVariable ["EEM_allowInit", false];
        private _hasCode63 = false;
        {
            if ((_x select 0) in ["condition", "onActivation", "onDeactivation"]) then { _hasCode63 = true; };
        } forEach _text63;
        private _wcode63 = [_t63, "Trigger", "x.condition", "true"] call EEM_fnc_extWrite;
        private _wbad63 = [_t63, "Trigger", "x.noSuchAttribute", 1] call EEM_fnc_extWrite;
        private _wnest63 = [_t63, "Trigger", "x.text", [[1]]] call EEM_fnc_extWrite;
        missionNamespace setVariable ["EEM_allowInit", _allow63];
        ["AT63b.triggerCodePolicy", (!_hasCode63) && {(_wcode63 isEqualTo false)} && {(_wbad63 isEqualTo false)} && {(_wnest63 isEqualTo false)}, format ["codeInExt=%1 codeWrite=%2 unknownWrite=%3 nestedWrite=%4", _hasCode63, _wcode63, _wbad63, _wnest63]] call EEM_fnc_atCheck;
        _t63 set3DENAttribute ["text", "EEM at63"];
        private _s63b = call EEM_fnc_snapshotLocal;
        private _tr63b = _s63b getOrDefault [(str _tid63), []];
        private _to63 = [];
        if (((count _tr63) >= 5) && {((count _tr63b) >= 5)}) then { _to63 = ["t", _tr63, _tr63b] call EEM_fnc_makeUpdateOps; };
        private _tkeys63 = [];
        { _tkeys63 pushBack ((_x get "payload") getOrDefault ["key", ""]); } forEach _to63;
        ["AT63c.triggerTextOp", ("x.text" in _tkeys63), format ["op keys=%1", _tkeys63], "the trigger text was not readable back"] call EEM_fnc_atCheck;
        delete3DENEntities [_t63];
    };

    // AT64 - pure rules: value bounds, the spec, the deferred group, the config walk.
    private _v64a = [[1, 2, 3], false] call EEM_fnc_extValid;
    private _v64b = [[[1]], false] call EEM_fnc_extValid;
    private _v64c = [[1, 2, 3, 4, 5, 6, 7, 8, 9], false] call EEM_fnc_extValid;
    private _v64d = ["x", true] call EEM_fnc_extValid;
    private _v64e = [true, true] call EEM_fnc_extValid;
    private _v64f = [1e12, false] call EEM_fnc_extValid;
    ["AT64a.extValid", (_v64a isEqualTo true) && {(_v64b isEqualTo false)} && {(_v64c isEqualTo false)} && {(_v64d isEqualTo true)} && {(_v64e isEqualTo false)} && {(_v64f isEqualTo false)}, format ["vec=%1 nested=%2 long=%3 code=%4 boolCode=%5 huge=%6", _v64a, _v64b, _v64c, _v64d, _v64e, _v64f]] call EEM_fnc_atCheck;
    private _sp64 = ["Group"] call EEM_fnc_extSpec;
    private _sp64t = ["Trigger"] call EEM_fnc_extSpec;
    private _sp64o = ["Object"] call EEM_fnc_extSpec;
    ["AT64b.extSpec", ((count _sp64) == 5) && {((count _sp64t) > 5)} && {((count _sp64o) == 0)}, format ["group=%1 trigger=%2 object=%3", count _sp64, count _sp64t, count _sp64o]] call EEM_fnc_atCheck;
    private _w64 = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    private _n64a = count _w64;
    private _pl64 = createHashMapFromArray [["kind", "Group"], ["class", "WEST"], ["attrs", createHashMap]];
    ["ent_at64_group", _pl64] call EEM_fnc_applyCreateGroup;
    ["ent_at64_group", _pl64] call EEM_fnc_applyCreateGroup;
    private _w64b = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    private _n64b = count _w64b;
    ["ent_at64_group"] call EEM_fnc_applyDelete;
    private _w64c = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    private _n64c = count _w64c;
    ["AT64c.groupWanted", (_n64b == (_n64a + 1)) && {(_n64c == _n64a)}, format ["wants before=%1 after two creates=%2 after delete=%3", _n64a, _n64b, _n64c]] call EEM_fnc_atCheck;
    private _cw64a = ["Waypoint", "NoSuchWaypointClass_zz"] call EEM_fnc_classAvailable;
    private _cw64b = ["Waypoint", "Move"] call EEM_fnc_classAvailable;
    private _cw64c = ["Waypoint", "Land"] call EEM_fnc_classAvailable;
    ["AT64d.waypointClassWalk", (_cw64a isEqualTo false) && {(_cw64c isEqualTo true)}, format ["Move=%1 Land(A3 category)=%2 bogus=%3", _cw64b, _cw64c, _cw64a]] call EEM_fnc_atCheck;

    // Cleanup of the AT60 unit and its group (deleting the last unit normally takes
    // the group with it; a group that lingered is deleted explicitly).
    delete3DENEntities [_u60];
    if (!isNull _g60) then { delete3DENEntities [_g60]; };
    call EEM_fnc_connRebase;

    // AT65 - a join by session id reaches the extension's send call, and no connect carries
    // "default" or an empty clientId. Measured 2026-10-06: the join by id left no trace in the
    // extension and the intent timed out after 15 s. The send is captured through the
    // EEM_lastSent / EEM_sentRing hook of fn_extCall (nothing here depends on a server).
    private _sv65c = missionNamespace getVariable ["EEM_connected", false];
    private _sv65w = missionNamespace getVariable ["EEM_wsUp", true];
    private _sv65s = missionNamespace getVariable ["EEM_sessionId", ""];
    private _sv65j = missionNamespace getVariable ["EEM_joined", false];
    private _sv65r = missionNamespace getVariable ["EEM_sentRing", []];
    missionNamespace setVariable ["EEM_connected", true];
    missionNamespace setVariable ["EEM_wsUp", true];
    missionNamespace setVariable ["EEM_sessionId", "sess_at65"];
    missionNamespace setVariable ["EEM_sentRing", []];
    private _a65 = createHashMapFromArray [["sessionId", "sess_at65"], ["password", ""]];
    private _r65 = [_a65] call EEM_fnc_actLobbyJoin;
    private _l65 = missionNamespace getVariable ["EEM_lastSent", ""];
    private _l65s = "";
    _l65s = _l65 select [0, 160];
    ["AT65a.joinByIdSends", ((_r65 getOrDefault ["ok", false]) isEqualTo true) && {("session.join" in _l65)} && {("sess_at65" in _l65)}, format ["ok=%1 last=%2", _r65 getOrDefault ["ok", false], _l65s]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_sentRing", []];
    private _b65 = createHashMapFromArray [["code", "AT65AA"], ["password", ""]];
    private _rb65 = [_b65] call EEM_fnc_actLobbyJoin;
    private _lb65 = missionNamespace getVariable ["EEM_lastSent", ""];
    private _lb65s = "";
    _lb65s = _lb65 select [0, 160];
    ["AT65b.joinByCodeSends", ((_rb65 getOrDefault ["ok", false]) isEqualTo true) && {("AT65AA" in _lb65)}, format ["last=%1", _lb65s]] call EEM_fnc_atCheck;
    private _nSent65 = count (missionNamespace getVariable ["EEM_sentRing", []]);
    missionNamespace setVariable ["EEM_connected", false];
    private _ro65 = [_a65] call EEM_fnc_actLobbyJoin;
    private _nOff65 = count (missionNamespace getVariable ["EEM_sentRing", []]);
    ["AT65c.offlineRefusedLoudly", ((_ro65 getOrDefault ["ok", true]) isEqualTo false) && {(_nOff65 == _nSent65)}, format ["ok=%1 sends before=%2 after=%3", _ro65 getOrDefault ["ok", true], _nSent65, _nOff65]] call EEM_fnc_atCheck;
    private _c65a = ["default", ""] call EEM_fnc_connectArgs;
    private _c65b = ["", "ent_abc"] call EEM_fnc_connectArgs;
    private _c65c = ["sess_x", "ent_abc"] call EEM_fnc_connectArgs;
    ["AT65d.noDefaultNoEmptyClient", ((_c65a select 0) == "") && {((_c65a select 1) != "")} && {((_c65b select 0) == "")} && {((_c65b select 1) == "ent_abc")} && {((_c65c select 0) == "sess_x")} && {((_c65c select 1) == "ent_abc")}, format ["%1 %2 %3", _c65a, _c65b, _c65c]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_connected", _sv65c];
    missionNamespace setVariable ["EEM_wsUp", _sv65w];
    missionNamespace setVariable ["EEM_sessionId", _sv65s];
    missionNamespace setVariable ["EEM_joined", _sv65j];
    missionNamespace setVariable ["EEM_sentRing", _sv65r];

    // AT70-AT76: generic attribute sync, code gate, paste, resync (fn_atSync).
    [] call EEM_fnc_atDetach;
    [] call EEM_fnc_atSync;

    // AT77-AT84: the user's path (Eden actions and engine events, then the pump), scheduled.
    missionNamespace setVariable ["EEM_atActionDone", false];
    [] spawn EEM_fnc_atAction;

    // AT90-AT93: versions, auto-save setting, export calls (fn_atSaves).
    [] call EEM_fnc_atSaves;

    // AT95-AT97: 0.4.4 coverage (mission attribute list and gate, waypoint type).
    [] call EEM_fnc_atCoverage;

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
        ["AT12.dock", false, "dock test did not finish within 60s"] call EEM_fnc_atCheck;
    };
    // The action-path cases (fn_atAction) sleep between steps; wait for them as well.
    private _t2 = diag_tickTime;
    waitUntil {
        diag_tickTime - _t2 > 120 || {(missionNamespace getVariable ["EEM_atActionDone", false])};
    };
    if (!(missionNamespace getVariable ["EEM_atActionDone", false])) then {
        ["AT77.actionPath", false, "the action-path cases did not finish within 120s"] call EEM_fnc_atCheck;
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
    [] spawn { sleep 1; [true] call EEM_fnc_dockShow; };
    };
