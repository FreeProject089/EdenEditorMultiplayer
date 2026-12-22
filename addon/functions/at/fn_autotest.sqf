    // In-engine autotest, run only by the @EEM-TEST build when Eden opens (EEM_test_run does
    // not exist). Each case reports through EEM_fnc_atCheck; the final DONE line holds the tally.
    // The top of this file runs unscheduled and cannot wait; from AT17 on, everything runs in one
    // spawned thread, which also calls the fn_at* blocks, so DONE stays the last line.
    missionNamespace setVariable ["EEM_atPass", 0];
    missionNamespace setVariable ["EEM_atFail", 0];
    missionNamespace setVariable ["EEM_atFailNames", []];
    // Reset too: the 10:28 run tallied skip=14 for 13 SKIP lines.
    missionNamespace setVariable ["EEM_atSkipNames", []];
    missionNamespace setVariable ["EEM_atStep", 0];
    diag_log "[EEM-AT] starting engine autotest";
    // What a fresh start looks like, put back and checked at the end (AT999.cleanState).
    private _atStart = ["take"] call EEM_fnc_atState;
    missionNamespace setVariable ["EEM_atStartState", _atStart];
    // Record-only sends: the fake sessions of AT65 / AT77 reached a live server on 127.0.0.1:8091
    // in the 10:28 run (unknown-session replies, a real sync.mismatch and its toast after DONE).
    // fn_extCall still fills EEM_lastSent / EEM_sentRing, which is what the cases check; nothing
    // leaves the game. A time, not a flag: an autotest killed half-way stops it after 10 minutes.
    missionNamespace setVariable ["EEM_atDrySendAt", diag_tickTime];
    systemChat "[EEM-AT] starting engine autotest";

    // AT1 - create + Eden ID (map-relative position, works on any terrain)
    private _p1 = [0] call EEM_fnc_atPos;
    private _e = create3DENEntity ["Object", "B_Soldier_F", _p1];
    private _eid = -1;
    if (!isNull _e) then { _eid = get3DENEntityID _e; };
    ["AT1.create", (!isNull _e) && {_eid isEqualType 0} && {_eid >= 0}, format ["id=%1 pos=%2", _eid, _p1]] call EEM_fnc_atCheck;

    // AT2 - get + unwrap (EEM_fnc_getAttr)
    private _pos = [_e, "position"] call EEM_fnc_getAttr;
    ["AT2.getAttr", (_pos isEqualType []) && {(count _pos) == 3} && {abs ((_pos select 0) - (_p1 select 0)) < 1}, format ["pos=%1", _pos]] call EEM_fnc_atCheck;

    // AT3 - set + readback
    _e set3DENAttribute ["rotation", [0, 0, 45]];
    private _rot = [_e, "rotation"] call EEM_fnc_getAttr;
    ["AT3.setAttr", (_rot isEqualTo [0, 0, 45]), format ["rot=%1", _rot]] call EEM_fnc_atCheck;

    // AT4 - the EEM snapshot contains the entity ('in' checks HashMap keys)
    private _snap = call EEM_fnc_snapshotLocal;
    private _found = (str _eid) in _snap;
    ["AT4.snapshot", (count _snap) >= 1 && {_found}, format ["entries=%1 found=%2", count _snap, _found]] call EEM_fnc_atCheck;

    // AT5 - delete. get3DENEntity on a deleted id returns a value that breaks isNull, so it
    // always goes through EEM_fnc_resolveEnt first, as in production code.
    delete3DENEntities [_e];
    private _rawGone = get3DENEntity _eid;
    if (isNil "_rawGone") then { _rawGone = objNull; };
    diag_log text format ["[EEM-AT] AT5 raw get3DENEntity-after-delete type=%1 value=%2", typeName _rawGone, str _rawGone];
    private _gone = [_rawGone] call EEM_fnc_resolveEnt;
    ["AT5.delete", isNull _gone, format ["gone=%1", isNull _gone]] call EEM_fnc_atCheck;

    // AT6 - ordered remote apply on real entities; the watermark is reset so crafted
    // revisions are contiguous.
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
    // A duplicate re-apply must not duplicate: same object count, the uuid still on the same entity.
    private _n6b = count (all3DENEntities select 0);
    [_op1] call EEM_fnc_applyRemoteOp;
    private _n6b2 = count (all3DENEntities select 0);
    private _same6b = ([_cuuid] call EEM_fnc_edenOfUuid) isEqualTo _cent;
    ["AT6b.idempotent", (!isNull _cent) && {(_n6b2 == _n6b)} && {_same6b} && {((missionNamespace getVariable ["EEM_lastApplied", 0]) == 1)}, format ["objects %1 -> %2 sameEntity=%3 lastApplied=%4", _n6b, _n6b2, _same6b, missionNamespace getVariable ["EEM_lastApplied", 0]]] call EEM_fnc_atCheck;
    // Gap buffering: rev 3 is parked until rev 2 arrives.
    private _op3 = ["op_at_3", "AT_PEER", _cuuid, 3, "entity.transform", createHashMapFromArray [["position", _p6c]]] call _mkOp;
    private _op2 = ["op_at_2", "AT_PEER", _cuuid, 2, "entity.transform", createHashMapFromArray [["position", _p6b]]] call _mkOp;
    [_op3] call EEM_fnc_applyRemoteOp;
    private _parked = (missionNamespace getVariable ["EEM_lastApplied", 0]) == 1;
    [_op2] call EEM_fnc_applyRemoteOp;
    private _cpos = [_cent, "position"] call EEM_fnc_getAttr;
    ["AT6c.gapOrder", _parked && {(missionNamespace getVariable ["EEM_lastApplied", 0]) == 3} && {abs ((_cpos select 0) - (_p6c select 0)) < 1}, format ["lastApplied=%1 pos=%2", missionNamespace getVariable ["EEM_lastApplied", 0], _cpos]] call EEM_fnc_atCheck;
    // Echo guard: a remote apply must not grow my own op stacks.
    private _myOps = missionNamespace getVariable ["EEM_myOps", []];
    ["AT6d.noEcho", (count _myOps) == 0, format ["myOps=%1", count _myOps]] call EEM_fnc_atCheck;
    // Remove the AT6 entity through a real delete op.
    private _opDel = ["op_at_4", "AT_PEER", _cuuid, 4, "entity.delete", createHashMap] call _mkOp;
    [_opDel] call EEM_fnc_applyRemoteOp;
    ["AT6e.applyDelete", isNull ([_cuuid] call EEM_fnc_edenOfUuid), ""] call EEM_fnc_atCheck;

    // AT7 - a remote mission attribute goes through fn_applyMissionAttr (variable section, binary
    // form, AGENTS.md 4.6) and reads back. A declared attribute: a custom one does not persist in
    // an unsaved session (4.9). The old value is put back the same way.
    private _old7 = "Scenario" get3DENMissionAttribute "IntelBriefingName";
    if (isNil "_old7") then { _old7 = ""; };
    [createHashMapFromArray [["section", "Scenario"], ["key", "IntelBriefingName"], ["value", "EEM at7"]]] call EEM_fnc_applyMissionAttr;
    private _rb7 = "Scenario" get3DENMissionAttribute "IntelBriefingName";
    if (isNil "_rb7") then { _rb7 = "<nil>"; };
    [createHashMapFromArray [["section", "Scenario"], ["key", "IntelBriefingName"], ["value", _old7]]] call EEM_fnc_applyMissionAttr;
    ["AT7.missionAttrApplied", (_rb7 isEqualTo "EEM at7"), format ["read back %1 (was %2)", _rb7, _old7]] call EEM_fnc_atCheck;

    // AT9 - connections add / remove (same step-by-step logging)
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
    // add3DENConnection returns nil even on success, so check the effect.
    private _types = _conns apply { _x select 0 };
    ["AT9.connAdd", ("Sync" in _types), format ["types=%1", _types]] call EEM_fnc_atCheck;
    remove3DENConnection ["Sync", [_a], _b];
    private _connsAfter = get3DENConnections _a;
    // Removing Sync leaves the automatic Group membership link, so only Sync must be gone.
    private _syncLeft = _connsAfter select { ((_x select 0) == "Sync") };
    ["AT9b.connRemove", (_syncLeft isEqualTo []), format ["after=%1", _connsAfter]] call EEM_fnc_atCheck;
    delete3DENEntities [_a, _b];

    // AT11 - JSON decoder round trip on a canned server frame (no network).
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
    // AT11b-d - garbage fed through the real dispatch path must be dropped (no inbox growth,
    // no abort). Asserted on behaviour because isNil on parser-failure values is unreliable.
    private _inboxBefore = count (missionNamespace getVariable ["EEM_inbox", []]);
    ['{oops'] call EEM_fnc_onNetFrame;
    '{oops' call EEM_fnc_onNetFrame;
    '{"a": truX}' call EEM_fnc_onNetFrame;
    private _inboxAfter = count (missionNamespace getVariable ["EEM_inbox", []]);
    ["AT11b.badFramesDropped", (_inboxAfter == _inboxBefore), format ["before=%1 after=%2", _inboxBefore, _inboxAfter]] call EEM_fnc_atCheck;
    private _enc = ([createHashMapFromArray [["a", "x y"], ["b", 2]]] call EEM_fnc_hashToJson);
    // HashMap iteration order is undefined: accept either key order.
    private _encOk = ((_enc == '{"a":"x y","b":2}')) || {(_enc == '{"b":2,"a":"x y"}')};
    ["AT11e.encode", _encOk, format ["enc=%1", _enc]] call EEM_fnc_atCheck;

    // AT12/AT20/AT21 - the native dock, driven through EEM_fnc_dockAct like a real click
    // and read back from the controls; calling helpers directly would not prove the wiring.
    // tools/check_dialog.cjs covers the wiring statically.
    //   AT12  pages show one group each, fold / unfold, hide / show, Eden display stays active
    //   AT20  hide + show restores the same state
    //   AT21  command line: help, unknown word, a preference toggled and restored
    //   AT21b a silent peer stays visible by default and fades with "only while they edit"
    //   AT21c the presence setting goes through the prefs action, is persisted and validated
    private _atDialogDone = false;
    [] spawn {
        waitUntil { !isNull (findDisplay 313) };
        uiSleep 1;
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
            for "_i" from 0 to 6 do {
                ["tab" + (str _i)] call EEM_fnc_dockAct;
                _vis = 0;
                for "_j" from 0 to 7 do {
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
            ["AT12.dock", true, "dock opened, 6 pages show one group each, fold, hide and show took, Eden stays active"] call EEM_fnc_atCheck;
        } else {
            ["AT12.dock", false, _res12] call EEM_fnc_atCheck;
        };

        // AT20 - hide, show, and the dock is back on the same page.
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
        // The answer area and its history are put back after (AGENTS.md 4.17).
        private _cmdOut21 = +(uiNamespace getVariable ["EEM_cmdOut", ["", []]]);
        private _cmdHist21 = +(uiNamespace getVariable ["EEM_cmdHist", []]);
        private _cmdAt21 = uiNamespace getVariable ["EEM_cmdHistAt", 0];
        uiNamespace setVariable ["EEM_dockNoteText", ""];
        ["help"] call EEM_fnc_dockCmd;
        private _helpTxt = uiNamespace getVariable ["EEM_dockNoteText", ""];
        ["nosuchword"] call EEM_fnc_dockCmd;
        private _unkTxt = uiNamespace getVariable ["EEM_dockNoteText", ""];
        ["toasts"] call EEM_fnc_dockCmd;
        private _after = missionNamespace getVariable ["EEM_toasts", true];
        ["toasts"] call EEM_fnc_dockCmd;
        private _restored = missionNamespace getVariable ["EEM_toasts", true];
        uiNamespace setVariable ["EEM_cmdOut", _cmdOut21];
        uiNamespace setVariable ["EEM_cmdHist", _cmdHist21];
        uiNamespace setVariable ["EEM_cmdHistAt", _cmdAt21];
        uiNamespace setVariable ["EEM_cmdRev", (uiNamespace getVariable ["EEM_cmdRev", 0]) + 1];
        // Compared with the translated texts: the dock answers in the player's language (EEM_lang).
        // help lists the commands in the card's answer area (AT194); the footer says where.
        private _helpOk = (_helpTxt != "") && {_helpTxt isEqualTo (["cmd.helpFoot"] call EEM_fnc_tr)};
        private _unkOk = (_unkTxt != "") && {_unkTxt isEqualTo (["cmd.unknown", "nosuchword"] call EEM_fnc_tr)};
        if (_helpOk && {_unkOk} && {!(_after isEqualTo _before)} && {_restored isEqualTo _before}) then {
            _r21 = "cli-ok";
        } else {
            _r21 = format ["FAIL help=%1 unknown=%2 toasts %3 -> %4 -> %5", _helpOk, _unkOk, _before, _after, _restored];
        };
        diag_log text format ["[EEM-AT] AT21 commandLine: %1", _r21];
        ["AT21.commandLine", _r21 == "cli-ok", _r21] call EEM_fnc_atCheck;

        // AT21b - a peer whose presence has not changed for 100 s stays visible by default and
        // fades with the setting on.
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
        private _good = [createHashMapFromArray [["activeOnly", true]]] call EEM_fnc_actPrefsSet;
        private _now21 = missionNamespace getVariable ["EEM_presenceActiveOnly", false];
        private _prof21 = profileNamespace getVariable ["EEM_presenceActiveOnly", false];
        private _bad21 = [createHashMapFromArray [["activeOnly", "yes"]]] call EEM_fnc_actPrefsSet;
        [createHashMapFromArray [["activeOnly", _saveAO]]] call EEM_fnc_actPrefsSet;
        private _refused = !((_bad21 getOrDefault ["ok", true]) isEqualTo true);
        private _goodOk = ((_good getOrDefault ["ok", false]) isEqualTo true);
        ["AT21c.activeOnlyPref", _goodOk && {_now21 isEqualTo true} && {_prof21 isEqualTo true} && {_refused}, format ["set=%1 mission=%2 profile=%3 badValueRefused=%4", _goodOk, _now21, _prof21, _refused]] call EEM_fnc_atCheck;

        missionNamespace setVariable ["EEM_atDialogDone", true];
    };

    // AT14 - per-user undo: capture a create as my op, undo it, apply the broadcast, the
    // entity is gone. The watermark and the remote-apply suspend window are reset: the
    // autotest runs within one frame, so AT6's suspendUntil would block capture.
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
    private _cap14 = call EEM_fnc_batchTail;
    [] call EEM_fnc_undoMyLast;
    // One user action is one batch. Each captured op is undone by its own inverse, except an
    // attribute op on an entity created in the same batch (what did not fit in the create op,
    // fn_genForCreate's 100 keys: measured 2026-12-09 with 3den Enhanced, 181 soldier
    // attributes): the delete of that create removes it. The unit's inverse is a delete.
    private _invs14 = call EEM_fnc_batchTail;
    private _isInv = true;
    private _undone14 = createHashMap;
    private _new14 = createHashMap;
    private _del14 = false;
    private _sub14 = 0;
    {
        if ((_x getOrDefault ["type", ""]) != "undo.inverse") then { _isInv = false; };
        _undone14 set [((_x getOrDefault ["payload", createHashMap]) getOrDefault ["undoes", ""]), true];
        if (((_x getOrDefault ["entityId", ""]) isEqualTo _uuid14) && {((((_x getOrDefault ["payload", createHashMap]) getOrDefault ["inverse", createHashMap]) getOrDefault ["type", ""]) isEqualTo "entity.delete")}) then { _del14 = true; };
    } forEach _invs14;
    {
        if ((_x getOrDefault ["type", ""]) isEqualTo "entity.create") then { _new14 set [(_x getOrDefault ["entityId", ""]), true]; };
    } forEach _cap14;
    {
        if (!((_x getOrDefault ["operationId", ""]) in _undone14)) then {
            if (((_x getOrDefault ["type", ""]) isEqualTo "entity.attribute") && {((_x getOrDefault ["entityId", ""]) in _new14)}) then { _sub14 = _sub14 + 1; } else { _isInv = false; };
        };
    } forEach _cap14;
    _isInv = _isInv && {_del14} && {(((count _invs14) + _sub14) == (count _cap14))};
    ["AT14b.inverseSubmitted", _isInv, format ["inverses=%1 withTheirEntity=%2 captured=%3 unitDelete=%4", count _invs14, _sub14, count _cap14, _del14]] call EEM_fnc_atCheck;
    // Emulate the server round trip: stamp the next revisions and apply as broadcast.
    private _r14 = missionNamespace getVariable ["EEM_lastApplied", 0];
    {
        _r14 = _r14 + 1;
        _x set ["revision", _r14];
        [_x] call EEM_fnc_applyRemoteOp;
    } forEach _invs14;
    // Whether the undo removed the unit is judged by the isolated AT15a below: this shared-queue
    // run cannot tell (AGENTS.md 4.17).

    // AT15b - redo resubmits the original create.
    [] call EEM_fnc_redoMyLast;
    // The redo resubmits the whole batch; find the unit's create by uuid and type.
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
    [_re15] call EEM_fnc_applyRemoteOp;

    // collect3DENHistory runs its block deferred, and registerEntity happens inside it
    // (fn_applyCreate), so the entity cannot resolve yet. This body is unscheduled and cannot
    // wait (sleep and waitUntil are refused here), so the uuid is stashed and looked at and
    // cleaned up later, after a real yield.
    missionNamespace setVariable ["EEM_at15cUuid", _uuid14];
    missionNamespace setVariable ["EEM_at15cRev", _rev15];

    // AT16 - snapshot restore: wipe and rebuild from a crafted snapshot (one live soldier,
    // one deleted, one mission attribute). Runs synchronously: drainInbox is unscheduled here.
    // The mission attribute is a declared one (AT7): a custom one does not persist in an unsaved
    // session (AGENTS.md 4.9), and EEM_* keys are refused by the allowlist (AT95b).
    private _old16 = "Scenario" get3DENMissionAttribute "IntelBriefingName";
    if (isNil "_old16") then { _old16 = ""; };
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
            ["mission", createHashMapFromArray [["Scenario.IntelBriefingName", "EEM at16"]]]
        ]]
    ];
    missionNamespace setVariable ["EEM_restorePending", _snap16];
    call EEM_fnc_drainInbox;
    private _ra16 = [_u16a] call EEM_fnc_edenOfUuid;
    private _rb16 = [_u16b] call EEM_fnc_edenOfUuid;
    private _restOk = (!(isNull _ra16)) && {(isNull _rb16)} && {((missionNamespace getVariable ["EEM_lastApplied", -1]) == 900)};
    ["AT16.restore", _restOk, format ["a=%1 bGone=%2 last=%3", !isNull _ra16, isNull _rb16, missionNamespace getVariable ["EEM_lastApplied", -1]]] call EEM_fnc_atCheck;
    // AT16b - the snapshot's mission attribute is written back by the restore.
    private _rb16m = "Scenario" get3DENMissionAttribute "IntelBriefingName";
    if (isNil "_rb16m") then { _rb16m = "<nil>"; };
    ["AT16b.missionRestore", (_rb16m isEqualTo "EEM at16"), format ["read back %1 (was %2)", _rb16m, _old16]] call EEM_fnc_atCheck;
    // Cleanup: remove the restored soldier, put the attribute back.
    private _ca = [_u16a] call EEM_fnc_edenOfUuid;
    if (!isNull _ca) then { delete3DENEntities [_ca]; };
    "Scenario" set3DENMissionAttribute ["IntelBriefingName", _old16];

    // AT22 - jsonParse returns nil for truncated input (a frame can be cut anywhere) and for a
    // trailing comma, where only the failure flag separates inner and outer arrays. The valid
    // control proves the parser is not refusing everything.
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

    // AT66 - past 10000: a string of 18000 characters with escapes in it (a compatibility bridge
    // chunk) and an array of 12000 numbers decode whole. The parse runs unscheduled, where the
    // engine stops a while loop after 10000 rounds; the two-PC run of 2026-12-14 lost every
    // bridge chunk to that ("reassembled message did not decode" in a loop, 6 fps).
    private _s66 = "";
    for "_i" from 1 to 1800 do { _s66 = _s66 + "01\23456""ab"; };
    private _txt66 = "";
    private _arr66 = [];
    for "_i" from 1 to 12000 do { _arr66 pushBack (_i mod 10); };
    _txt66 = [createHashMapFromArray [["kind", "at66"], ["s", _s66], ["a", _arr66]]] call EEM_fnc_msgToJson;
    private _j66 = [_txt66] call EEM_fnc_jsonParse;
    private _ok66 = false;
    private _got66 = "nil";
    if (!isNil "_j66") then {
        if (_j66 isEqualType createHashMap) then {
            _ok66 = ((_j66 getOrDefault ["s", ""]) isEqualTo _s66) && {(_j66 getOrDefault ["a", []]) isEqualTo _arr66};
            _got66 = format ["s=%1 chars a=%2 values", count (_j66 getOrDefault ["s", ""]), count (_j66 getOrDefault ["a", []])];
        };
    };
    ["AT66.jsonPast10000", _ok66, format ["sent s=%1 chars a=%2 values (json %3 chars), got %4", count _s66, count _arr66, count _txt66, _got66]] call EEM_fnc_atCheck;

    // AT_EXT - extension-state classifier on synthetic results (second argument false: no state
    // written). ["",-1,403] is what every call returns when BattlEye blocks the DLL; a loaded
    // extension refusing an argument returns a message and must still classify as "ok".
    private _x1 = [["", -1, 403], false] call EEM_fnc_extState;
    private _x2 = [["", -1, 0], false] call EEM_fnc_extState;
    private _x3 = [[], false] call EEM_fnc_extState;
    private _x4 = [["ok", 0, 0], false] call EEM_fnc_extState;
    private _x5 = [["bad url (want ws://host:port/path)", 2, 0], false] call EEM_fnc_extState;
    ["AT_EXT.extState", ((_x1 isEqualTo "blocked") && {(_x2 isEqualTo "missing")} && {(_x3 isEqualTo "missing")} && {(_x4 isEqualTo "ok")} && {(_x5 isEqualTo "ok")}), format ["403=%1 rc-1=%2 empty=%3 ok=%4 badurl=%5", _x1, _x2, _x3, _x4, _x5]] call EEM_fnc_atCheck;

    // AT23 - fragFeed: a 2-part reassembly out of order, a fragment whose n disagrees with the
    // first, and one with an index outside n. n is fixed by the first fragment, otherwise a
    // disagreeing one could complete the message early with holes.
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

    // AT26 - a session.state for a reconnect to the same session must not rebaseline: the
    // baseline is what makes offline edits show up in the next diff. The capture timer is
    // armed instead. A different session must rebaseline. State is restored afterwards.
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

    // AT27 - the resume token is kept per (session, clientId) and sent only to that pair; name
    // and colour ride along. The extension token is put back afterwards.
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

    // AT17 - convergence with a real second client (tests/eden_pair.ts through the real
    // server): wait for its command, check the engine applied its op, and report back on the
    // mission-attribute channel it polls. Solo runs SKIP. That channel may not work at all
    // until the mission is saved (AGENTS.md 4.9).
    // Runs in a spawn because waiting is refused in the unscheduled body (§4.5); the rest of the
    // autotest, summary included, runs in it so DONE stays the last line. Waits use uiSleep and
    // diag_tickTime: simulation time can stand still in Eden (§4.27).
    [] spawn {
    private _atStart = missionNamespace getVariable ["EEM_atStartState", createHashMap];
    // The peer sends low revisions and AT16 left lastApplied at 900: reset the ordering state
    // like a fresh client, or every peer op would be dropped as stale.
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_pendingOps", createHashMap];
    missionNamespace setVariable ["EEM_seenOpIds", []];
    diag_log "[EEM-AT] AT17 reset lastApplied=0 pendingOps={} seen=[]";
    private _cmd17 = "";
    private _wait17 = diag_tickTime + 25;
    while {diag_tickTime < _wait17} do {
        private _probe = "Scenario" get3DENMissionAttribute "EEM_pair_cmd";
        // get3DENMissionAttribute returns nil for an unknown attribute: test isNil first (4.2).
        private _got = false;
        if (!isNil "_probe") then {
            if (_probe isEqualType "") then {
                if (_probe != "") then { _cmd17 = _probe; _got = true; };
            };
        };
        if (_got) then { break; };
        uiSleep 0.25;
    };
    if (_cmd17 == "") then {
        ["AT17.pair", false, "no peer published EEM_pair_cmd within 25s", "no second client attached (solo run)"] call EEM_fnc_atCheck;
    } else {
        // The peer also publishes the position it sent; worldSize cannot be guessed here.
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

        // Let the capture pump deliver the peer's create op.
        private _deadline17 = diag_tickTime + 15;
        private _ent17 = objNull;
        while {diag_tickTime < _deadline17} do {
            _ent17 = [_cmd17] call EEM_fnc_edenOfUuid;
            if (!isNull _ent17) then { break; };
            uiSleep 0.25;
        };
        // A resolved entity proves create3DENEntity ran for a foreign client's op.
        private _pairCreate = !isNull _ent17;
        ["AT17.pairApply", _pairCreate, format ["cmd=%1 resolved=%2", _cmd17, _pairCreate]] call EEM_fnc_atCheck;

        // The engine position must match what the peer sent (millimetre integers, compared loosely).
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

        // Echo guard across a real socket (same invariant as AT6d): outbox empty, applyDepth 0.
        private _ob17 = count (missionNamespace getVariable ["EEM_outbox", []]);
        private _ad17 = missionNamespace getVariable ["EEM_applyDepth", 0];
        ["AT17.pairNoEcho", (_ob17 == 0) && {_ad17 == 0}, format ["outbox=%1 applyDepth=%2", _ob17, _ad17]] call EEM_fnc_atCheck;

        // Report on the channel the peer polls; the capture pump turns it into a mission.attribute op.
        // The peer parses key=value pairs, not positions.
        private _res17 = format ["apply=%1,pos=%2,noEcho=%3|rev=%4", _pairCreate, _posOk, (_ob17 == 0) && {_ad17 == 0}, missionNamespace getVariable ["EEM_lastApplied", -1]];
        "Scenario" set3DENMissionAttribute ["EEM_pair_result", _res17];

        // Do not leave the peer's object in the mission.
        if (_pairCreate) then { delete3DENEntities [_ent17]; };
        "Scenario" set3DENMissionAttribute ["EEM_pair_cmd", ""];
        "Scenario" set3DENMissionAttribute ["EEM_pair_pos", ""];
    };

    // AT10 - a scripted edit fires OnHistoryChange through the live handler of this generation
    // (init3DEN's EEM_h_hist counts EEM_histEvents, then arms the capture the echo guard relies
    // on). Judged after a yield, on its own edit, so earlier cases cannot make it pass.
    private _h10 = missionNamespace getVariable ["EEM_histEvents", 0];
    private _e10 = objNull;
    isNil {
        _e10 = create3DENEntity ["Object", "B_Soldier_F", [9] call EEM_fnc_atPos];
        if (!isNull _e10) then { _e10 set3DENAttribute ["rotation", [0, 0, 10]]; };
    };
    uiSleep 0.5;
    private _h10b = missionNamespace getVariable ["EEM_histEvents", 0];
    if (isNull _e10) then {
        ["AT10.historyEvent", false, "create3DENEntity returned nothing", "no test object could be created"] call EEM_fnc_atCheck;
    } else {
        ["AT10.historyEvent", (_h10b > _h10), format ["history events %1 -> %2", _h10, _h10b]] call EEM_fnc_atCheck;
        isNil { delete3DENEntities [_e10]; };
    };

    // AT18 - raw set3DENAttribute ["position", ...] with no EEM wrapper, to tell an engine
    // limitation from a fault in our apply path.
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
    // Same entity through the EEM wrapper, to separate the two paths.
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

    // AT18c - a literal array and a variable array must behave the same in set3DENAttribute.
    // Both move the entity; kept as a regression guard.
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
          ["AT18c.varArrayMatchesLiteral", false, "create3DENEntity returned nothing", "no test object could be created"] call EEM_fnc_atCheck;
      };

      // AT19 - colour hex parser: letters, round trip, and refusals. SQF's toNumber "A" is 0,
      // not 10, which silently turned lettered colours into wrong shades.
      private _hexCases = [
          ["#437A22", [0.263, 0.478, 0.133]],
          ["#FFFFFF", [1, 1, 1]],
          ["#000000", [0, 0, 0]],
          // Lower case: 0xab, 0xcd, 0xef over 255.
          ["#abcdef", [0.671, 0.804, 0.937]]
      ];
      private _hexBad = ["", "437A2", "437A222", "GGGGGG", "#437A2Z", "#12 456"];
      private _hexFails = [];
      {
          private _hexIn = _x select 0;
          private _r = ["toRgb", _hexIn] call EEM_fnc_colorHex;
          private _ok = _r select 0;
          // Compare each channel in one expression, without a local for the expected triple:
          // that local read in a later loop reports "Variable undefined".
          if !(_ok) then {
              _hexFails pushBack (format ["%1 rejected, should parse", _x]);
          } else {
              if (abs (((_r select 1) select 0) - ((_x select 1) select 0)) > 0.005) then { _hexFails pushBack (format ["%1 red got %2 want %3", _x, (_r select 1) select 0, (_x select 1) select 0]); };
              if (abs (((_r select 1) select 1) - ((_x select 1) select 1)) > 0.005) then { _hexFails pushBack (format ["%1 green got %2 want %3", _x, (_r select 1) select 1, (_x select 1) select 1]); };
              if (abs (((_r select 1) select 2) - ((_x select 1) select 2)) > 0.005) then { _hexFails pushBack (format ["%1 blue got %2 want %3", _x, (_r select 1) select 2, (_x select 1) select 2]); };
          };
      } forEach _hexCases;
      // A second forEach right after the first made the preprocessor report an error on the
      // first loop's closing line, so the refusal pass uses a for loop (AGENTS.md 4.15).
      for "_i" from 0 to (count _hexBad) - 1 do {
          private _badIn = _hexBad select _i;
          private _r2 = ["toRgb", _badIn] call EEM_fnc_colorHex;
          if (_r2 select 0) then { _hexFails pushBack (format ["%1 accepted, should be refused", _badIn]); };
      };
      // Round trip: toHex(toRgb(x)) must return x in upper case, with the hash.
      {
          private _back = ["toHex", (["toRgb", _x] call EEM_fnc_colorHex) select 1] call EEM_fnc_colorHex;
          if ((_back select 0) && {!((_back select 1) isEqualTo (toUpper _x))}) then {
              _hexFails pushBack (format ["round trip %1 -> %2", _x, _back select 1]);
          };
      } forEach (["#437A22", "#FFFFFF", "#000000"]);
      ["AT19.colorHex", (count _hexFails) == 0, format ["%1", _hexFails]] call EEM_fnc_atCheck;
      diag_log text format ["[EEM-AT] AT19 colorHex letters, rejections and round trip, %1 problem(s)", count _hexFails];


    // AT15 leftover: the shared-queue run cannot judge the redo (AT16 replaced the uuid map in
    // between), so it is only logged and cleaned up (AGENTS.md 4.17). The isolated AT15c below
    // gives the verdict.
    private _u15c = missionNamespace getVariable ["EEM_at15cUuid", ""];
    if (_u15c != "") then {
        missionNamespace setVariable ["EEM_at15cUuid", ""];
        private _e15c = [_u15c] call EEM_fnc_edenOfUuid;
        private _has15c = false;
        if (!isNull _e15c) then { _has15c = true; };
        diag_log text format ["[EEM-AT] AT15c uuidUnderTest=%1 resolved=%2 (measurement only: shared apply queue, and AT16 reset the uuid map; the verdict is the isolated AT15c below)", _u15c, _has15c];
        // Cleanup runs here, after the deferred create has landed.
        if (!isNull _e15c) then { delete3DENEntities [_e15c]; [_u15c] call EEM_fnc_forgetEntity; };
    };

    // AT15c (isolated), AT15d/e, AT24, AT25. The apply path needs an unscheduled context (collect3DENHistory), so each apply runs in
    // isNil { } and _settle then waits for EEM_applyQueue to drain. The queue is drained first
    // and the identity maps are swapped for empty ones (and restored), so AT15c judges the
    // redo alone.
    private _settle = {
        private _t0 = diag_tickTime;
        waitUntil {
            uiSleep 0.05;
            ((count (missionNamespace getVariable ["EEM_applyQueue", []])) == 0) || {(diag_tickTime - _t0) > 3}
        };
        uiSleep 0.25;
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

    // AT15c: one session, one entity, one undo, one redo.
    private _u15 = call EEM_fnc_newUuid;
    private _e15 = objNull;
    isNil {
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        _e15 = create3DENEntity ["Object", "B_Soldier_F", [19] call EEM_fnc_atPos];
        if (!isNull _e15) then { [_u15, get3DENEntityID _e15] call EEM_fnc_registerEntity; };
        call EEM_fnc_captureDiff;
    };
    private _my15 = missionNamespace getVariable ["EEM_myOps", []];
    // The unit's create must be in the last batch (its auto group and link come with it).
    private _cap15 = false;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.create") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15)}) then { _cap15 = true; };
    } forEach (call EEM_fnc_batchTail);
    private _capL15 = call EEM_fnc_batchTail;
    private _nCap15 = count _capL15;
    isNil { [] call EEM_fnc_undoMyLast; };
    // One inverse per captured op, except an attribute op on an entity created in the same batch
    // (removed by the delete of that create, as in AT14b); the unit's inverse is a delete.
    private _invs15 = call EEM_fnc_batchTail;
    private _invOk15 = (_nCap15 > 0);
    private _invDel15 = false;
    private _undone15 = createHashMap;
    private _new15 = createHashMap;
    private _sub15 = 0;
    {
        if ((_x getOrDefault ["type", ""]) isNotEqualTo "undo.inverse") then { _invOk15 = false; };
        _undone15 set [((_x getOrDefault ["payload", createHashMap]) getOrDefault ["undoes", ""]), true];
        if (((_x getOrDefault ["entityId", ""]) isEqualTo _u15) && {((((_x getOrDefault ["payload", createHashMap]) getOrDefault ["inverse", createHashMap]) getOrDefault ["type", ""]) isEqualTo "entity.delete")}) then { _invDel15 = true; };
    } forEach _invs15;
    {
        if ((_x getOrDefault ["type", ""]) isEqualTo "entity.create") then { _new15 set [(_x getOrDefault ["entityId", ""]), true]; };
    } forEach _capL15;
    {
        if (!((_x getOrDefault ["operationId", ""]) in _undone15)) then {
            if (((_x getOrDefault ["type", ""]) isEqualTo "entity.attribute") && {((_x getOrDefault ["entityId", ""]) in _new15)}) then { _sub15 = _sub15 + 1; } else { _invOk15 = false; };
        };
    } forEach _capL15;
    _invOk15 = _invOk15 && {_invDel15} && {(((count _invs15) + _sub15) == _nCap15)};
    if (_invOk15) then {
        {
            [_x] call _stamp;
            isNil { [_x] call EEM_fnc_applyRemoteOp; };
        } forEach _invs15;
    };
    private _left15a = call _settle;
    private _gone15 = isNull ([_u15] call EEM_fnc_edenOfUuid);
    isNil { [] call EEM_fnc_redoMyLast; };
    // The redo resubmits the whole batch in order; the unit's create keeps its uuid.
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
    diag_log text format ["[EEM-AT] AT15c isolated: created-op=%1 inverse-op=%2 goneAfterUndo=%3 redo-op-keeps-uuid=%4 resolvedAfterRedo=%5 queueLeft=%6/%7 captured/withTheirEntity/redone=%8", _cap15, _invOk15, _gone15, _reOk15, _has15, _left15a, _left15b, [_nCap15, _sub15, count _my15c]];
    ["AT15a.goneAfterUndoIsolated", _cap15 && {_invOk15} && {_gone15}, format ["created-op=%1 inverse-op=%2 gone=%3", _cap15, _invOk15, _gone15]] call EEM_fnc_atCheck;
    ["AT15c.redone", _reOk15 && {_has15}, format ["uuid=%1 redoOpKeepsUuid=%2 resolved=%3 queueLeft=%4", _u15, _reOk15, _has15, _left15b]] call EEM_fnc_atCheck;
    if (!isNull _back15) then { isNil { delete3DENEntities [_back15]; }; };
    [_u15] call EEM_fnc_forgetEntity;

    // AT15d/e: the tail of a create sent in a later batch than the create.
    // A create op carries EEM_genCreateMaxKeys attributes (3 here); the rest is its tail. With
    // the slice at 0, no budget and nothing selected, the first pass does not read the unit;
    // selecting it makes the second pass send the tail alone. That batch has nothing invertible:
    // undo must not stop on it but undo the create with it (seen 2026-12-09 with 3den Enhanced:
    // 181 soldier attributes, 100 in the create).
    private _sv15d = [
        missionNamespace getVariable ["EEM_genCreateMaxKeys", 100],
        missionNamespace getVariable ["EEM_genSlice", 12],
        missionNamespace getVariable ["EEM_genBudgetSec", 0.02],
        missionNamespace getVariable ["EEM_genSweepSlice", 40]
    ];
    missionNamespace setVariable ["EEM_genCreateMaxKeys", 3];
    missionNamespace setVariable ["EEM_genSlice", 0];
    missionNamespace setVariable ["EEM_genBudgetSec", -1];
    missionNamespace setVariable ["EEM_genSweepSlice", 0];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_redoStack", []];
    missionNamespace setVariable ["EEM_myPreimages", createHashMap];
    private _u15d = call EEM_fnc_newUuid;
    private _e15d = objNull;
    isNil {
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        set3DENSelected [];
        _e15d = create3DENEntity ["Object", "B_Soldier_F", [23] call EEM_fnc_atPos];
        if (!isNull _e15d) then { [_u15d, get3DENEntityID _e15d] call EEM_fnc_registerEntity; };
        set3DENSelected [];
        missionNamespace setVariable ["EEM_genSweepLeft", 0];
        missionNamespace setVariable ["EEM_captureSuspendUntil", 0];
        call EEM_fnc_captureDiff;
    };
    private _b1d = call EEM_fnc_batchTail;
    private _c1d = false;
    private _a1d = 0;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.create") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15d)}) then { _c1d = true; };
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.attribute") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15d)}) then { _a1d = _a1d + 1; };
    } forEach _b1d;
    isNil {
        set3DENSelected [_e15d];
        missionNamespace setVariable ["EEM_genSweepLeft", 0];
        missionNamespace setVariable ["EEM_captureSuspendUntil", 0];
        call EEM_fnc_captureDiff;
    };
    private _b2d = call EEM_fnc_batchTail;
    private _t2d = 0;
    private _o2d = 0;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.attribute") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15d)}) then { _t2d = _t2d + 1; } else { _o2d = _o2d + 1; };
    } forEach _b2d;
    // The situation under test: create alone in batch 1, its tail alone in batch 2.
    private _setup15d = _c1d && {(_a1d == 0)} && {(_t2d > 0)} && {(_o2d == 0)} && {!(_b2d isEqualTo _b1d)};
    isNil { [] call EEM_fnc_undoMyLast; };
    private _inv15d = call EEM_fnc_batchTail;
    private _allInv15d = ((count _inv15d) > 0);
    private _del15d = false;
    {
        if ((_x getOrDefault ["type", ""]) isNotEqualTo "undo.inverse") then { _allInv15d = false; };
        if (((_x getOrDefault ["entityId", ""]) isEqualTo _u15d) && {((((_x getOrDefault ["payload", createHashMap]) getOrDefault ["inverse", createHashMap]) getOrDefault ["type", ""]) isEqualTo "entity.delete")}) then { _del15d = true; };
    } forEach _inv15d;
    if (_allInv15d && {_del15d}) then {
        {
            [_x] call _stamp;
            isNil { [_x] call EEM_fnc_applyRemoteOp; };
        } forEach _inv15d;
    };
    private _left15d = call _settle;
    private _gone15d = isNull ([_u15d] call EEM_fnc_edenOfUuid);
    isNil { [] call EEM_fnc_redoMyLast; };
    private _re15d = call EEM_fnc_batchTail;
    private _rc15d = false;
    private _rt15d = 0;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.create") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15d)}) then { _rc15d = true; };
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.attribute") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15d)}) then { _rt15d = _rt15d + 1; };
    } forEach _re15d;
    if (_rc15d) then {
        {
            [_x] call _stamp;
            isNil { [_x] call EEM_fnc_applyRemoteOp; };
        } forEach _re15d;
    };
    private _left15e = call _settle;
    private _back15d = [_u15d] call EEM_fnc_edenOfUuid;
    // Measurement: how many tail values read back on the redone unit (an engine-normalised
    // value can differ, so this is logged, not judged).
    private _same15d = 0;
    private _k15d = "";
    private _v15d = [];
    if (!isNull _back15d) then {
        {
            if (((_x getOrDefault ["type", ""]) isEqualTo "entity.attribute") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u15d)}) then {
                _k15d = ((_x getOrDefault ["payload", createHashMap]) getOrDefault ["key", ""]) select [2];
                _v15d = [_back15d, _k15d, []] call EEM_fnc_attrOr;
                if (_v15d isEqualTo ((_x getOrDefault ["payload", createHashMap]) getOrDefault ["value", []])) then { _same15d = _same15d + 1; };
            };
        } forEach _re15d;
    };
    diag_log text format ["[EEM-AT] AT15d tail: createAlone=%1 tailAlone=%2 (other ops=%3) undoInverses=%4 unitDelete=%5 gone=%6 redoCreate=%7 redoTail=%8 resolved=%9", (_c1d && {(_a1d == 0)}), _t2d, _o2d, count _inv15d, _del15d, _gone15d, _rc15d, _rt15d, !isNull _back15d];
    diag_log text format ["[EEM-AT] AT15d tail values read back after redo: %1 of %2, queueLeft=%3/%4", _same15d, _rt15d, _left15d, _left15e];
    ["AT15d.tailUndoNotStalled", _setup15d && {_allInv15d} && {_del15d} && {_gone15d}, format ["setup=%1 tailOps=%2 inverses=%3 unitDelete=%4 gone=%5", _setup15d, _t2d, count _inv15d, _del15d, _gone15d]] call EEM_fnc_atCheck;
    ["AT15e.tailRedoComplete", _setup15d && {_rc15d} && {(_rt15d == _t2d)} && {!isNull _back15d}, format ["redoCreate=%1 redoTail=%2 of %3 resolved=%4", _rc15d, _rt15d, _t2d, !isNull _back15d]] call EEM_fnc_atCheck;
    if (!isNull _back15d) then { isNil { delete3DENEntities [_back15d]; }; };
    if ((!isNull _e15d) && {!(_e15d isEqualTo _back15d)}) then { isNil { delete3DENEntities [_e15d]; }; };
    [_u15d] call EEM_fnc_forgetEntity;
    isNil { set3DENSelected []; };
    missionNamespace setVariable ["EEM_genCreateMaxKeys", _sv15d select 0];
    missionNamespace setVariable ["EEM_genSlice", _sv15d select 1];
    missionNamespace setVariable ["EEM_genBudgetSec", _sv15d select 2];
    missionNamespace setVariable ["EEM_genSweepSlice", _sv15d select 3];

    // AT24: two creates with the same entity id leave one entity.
    // Different operationIds, same entityId (a retransmitted create, or a redo racing its echo).
    // applyCreate checks at execution time, so the second must be a no-op.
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

    // AT25: undo, redo, undo again of a transform ends on the original position.
    // Server round trip emulated as in AT14/AT15: stamp the next revision, apply as broadcast.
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
        // The create and its auto-group link are the baseline; only the move is under test.
        missionNamespace setVariable ["EEM_connBaseline", call EEM_fnc_connKeys];
        missionNamespace setVariable ["EEM_connReady", true];
        if (!isNull _e25) then { _e25 set3DENAttribute ["position", _p25b]; };
        call EEM_fnc_captureDiff;
    };
    // The move must be captured as one transform of the unit, with no group or link op.
    private _tr25 = false;
    private _noise25 = 0;
    {
        if (((_x getOrDefault ["type", ""]) isEqualTo "entity.transform") && {((_x getOrDefault ["entityId", ""]) isEqualTo _u25)}) then { _tr25 = true; } else { _noise25 = _noise25 + 1; };
    } forEach (call EEM_fnc_batchTail);
    _tr25 = _tr25 && {(_noise25 == 0)};
    private _step25 = {
        // Apply the last batch (pushed by undo / redo) as the broadcast, one revision per op.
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

    // Restore the shared state for the remaining cases.
    missionNamespace setVariable ["EEM_uuidToEden", _sv40 select 0];
    missionNamespace setVariable ["EEM_edenToUuid", _sv40 select 1];
    missionNamespace setVariable ["EEM_baseline", _sv40 select 2];
    missionNamespace setVariable ["EEM_joined", _sv40 select 3];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_redoStack", []];

    // AT30 - presence.update shape: bounded selection, name, hex colour.
    private _uu30 = [];
    for "_i30" from 1 to 70 do { _uu30 pushBack (format ["at30_%1", _i30]); };
    private _cam30 = [[100, 200, 30], [0, 1, 0]];
    private _m30 = [_uu30, _cam30, "at30_1"] call EEM_fnc_presenceMsg;
    private _col30 = _m30 getOrDefault ["color", ""];
    private _okCol30 = (_col30 isEqualType "") && {((count _col30) == 7) || ((count _col30) == 9)} && {((_col30 select [0, 1]) isEqualTo "#")};
    private _okShape30 = ((_m30 getOrDefault ["kind", ""]) isEqualTo "presence.update") && {((count (_m30 getOrDefault ["selection", []])) == 64)} && {((_m30 getOrDefault ["camera", []]) isEqualTo _cam30)} && {((_m30 getOrDefault ["editing", ""]) isEqualTo "at30_1")} && {((count (_m30 getOrDefault ["name", ""])) <= 32)};
    ["AT30.presenceShape", _okCol30 && {_okShape30}, format ["colour=%1 shape=%2 selection=%3", _col30, _okShape30, count (_m30 getOrDefault ["selection", []])]] call EEM_fnc_atCheck;

    // AT31 - presence.state in: self skipped, peer recorded with a colour and a view cone, name
    // bounded. Live state is restored afterwards.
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

    // AT32 - missing content: park a create of a class nobody has, fold a later transform and
    // attribute into the record, and check the uuid never reaches Eden or the baseline (so
    // captureDiff cannot echo a delete).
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

    // AT32b - the same rule through the real path: applyCreate of a missing class parks the
    // record and a later captureDiff emits no entity.delete for it. The baseline is reset first,
    // and the guards that make captureDiff exit silently are cleared and logged, so a vacuous
    // pass is visible.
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

    // AT33 - world check: another terrain is refused (the message names it); the same terrain
    // and an absent world are accepted.
    private _mm33 = createHashMapFromArray [["kind", "session.state"], ["world", "EEM_AT_OtherTerrain"], ["requiredMods", []]];
    private _wc33 = [_mm33] call EEM_fnc_worldCheck;
    private _msg33 = _wc33 getOrDefault ["message", ""];
    private _mm33b = createHashMapFromArray [["kind", "session.state"], ["world", worldName]];
    private _wc33b = [_mm33b] call EEM_fnc_worldCheck;
    private _mm33c = createHashMapFromArray [["kind", "session.state"]];
    private _wc33c = [_mm33c] call EEM_fnc_worldCheck;
    private _okW33 = ((_wc33 getOrDefault ["ok", true]) isEqualTo false) && {((_msg33 find "EEM_AT_OtherTerrain") >= 0)} && {((_wc33b getOrDefault ["ok", false]) isEqualTo true)} && {((_wc33c getOrDefault ["ok", false]) isEqualTo true)};
    ["AT33.worldMismatch", _okW33, format ["message=%1 same=%2 none=%3", _msg33, _wc33b getOrDefault ["ok", "?"], _wc33c getOrDefault ["ok", "?"]]] call EEM_fnc_atCheck;

    // AT34 - the join frame carries the terrain (both join paths use joinMsg), and actArg passes
    // a password through untouched (no trim, no 128 cut).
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

    // AT35 - a session.state for another terrain, through dispatchMsg, leaves the session
    // (EEM_joined false, EEM_refusedSid set, no session id) and drops frames still in flight.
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

    // AT44-AT47 pin what the old web panel test pinned by reading source text; here the functions
    // run and their output is read. Each case is one isNil block: this thread is scheduled, and a
    // frame pump running between "fake a session" and "put it back" would act on the fake one.
    // Every variable touched is saved first (nil kept as nil) and put back. The dry-send window
    // (fn_extCall) is pinned at the start of each block, so no frame built here leaves the game.
    private _save4x = {
        private _out = [];
        {
            private _sv = missionNamespace getVariable _x;
            if (isNil "_sv") then {
                _out pushBack [_x, nil];
            } else {
                if ((_sv isEqualType []) || {(_sv isEqualType createHashMap)}) then { _sv = +_sv; };
                _out pushBack [_x, _sv];
            };
        } forEach _this;
        _out
    };
    private _back4x = {
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _this;
    };
    // The last frame fn_extCall recorded, decoded; an empty map when there is none.
    private _sent4x = {
        private _j = missionNamespace getVariable ["EEM_lastSent", ""];
        private _m = [_j] call EEM_fnc_jsonParse;
        if (isNil "_m") then { _m = createHashMap; };
        if (!(_m isEqualType createHashMap)) then { _m = createHashMap; };
        _m
    };
    // identityAttach clears the extension's resume token when it is asked about another session.
    // Hand back the one of the real session, as fn_netConnect does (AT27 does the same).
    private _resume4x = {
        private _tkm = createHashMap;
        [_tkm, (missionNamespace getVariable ["EEM_sessionId", ""])] call EEM_fnc_identityAttach;
        private _tk = _tkm getOrDefault ["resumeToken", ""];
        if (_tk != "") then { ["EEM", "resume", [_tk]] call EEM_fnc_extCall; };
    };

    // AT44 - the join frames of the three live join paths, read back from what was sent: panelJoin
    // by id (resumes from lastApplied on the same session) and by code, panelHost's session.create,
    // and a join.request from the server through dispatchMsg. Each advertises caps ["frag"]: without
    // it the server never splits a big frame and the extension cannot deliver it. A join.request
    // that did not come from the server sends nothing and moves nobody.
    // fn_netConnect is not called: its connect goes to callExtension directly, which the dry send
    // does not catch, so it would really connect. Its join branch builds the frame with joinMsg and
    // identityAttach, the same two calls panelJoin makes here; its listen-mode session.list writes
    // caps by hand and nothing checks that one.
    isNil {
        missionNamespace setVariable ["EEM_atDrySendAt", diag_tickTime];
        private _sv44 = ["EEM_connected", "EEM_wsUp", "EEM_sessionId", "EEM_clientId", "EEM_menuSession", "EEM_listening", "EEM_joined", "EEM_lastApplied", "EEM_lastSent", "EEM_sentRing"] call _save4x;
        missionNamespace setVariable ["EEM_connected", true];
        missionNamespace setVariable ["EEM_wsUp", true];
        missionNamespace setVariable ["EEM_clientId", "at44-client"];
        missionNamespace setVariable ["EEM_sessionId", "at44_sid"];
        missionNamespace setVariable ["EEM_lastApplied", 44];
        missionNamespace setVariable ["EEM_lastSent", ""];
        private _a44 = ["at44_sid", "", ""] call EEM_fnc_panelJoin;
        private _ja = call _sent4x;
        missionNamespace setVariable ["EEM_lastSent", ""];
        private _b44 = ["", "AT44CODE", "pw 44"] call EEM_fnc_panelJoin;
        private _jb = call _sent4x;
        missionNamespace setVariable ["EEM_lastSent", ""];
        private _c44 = ["AT44 title", "private", "", 100] call EEM_fnc_panelHost;
        private _jc = call _sent4x;
        // Same session id first, so the request is a reconnect and resetSessionState stays out.
        missionNamespace setVariable ["EEM_lastSent", ""];
        missionNamespace setVariable ["EEM_sessionId", "at44_req"];
        [createHashMapFromArray [["v", 1], ["kind", "join.request"], ["via", "server"], ["sessionId", "at44_req"]]] call EEM_fnc_dispatchMsg;
        private _jd = call _sent4x;
        private _lis44 = missionNamespace getVariable ["EEM_listening", true];
        missionNamespace setVariable ["EEM_lastSent", ""];
        [createHashMapFromArray [["v", 1], ["kind", "join.request"], ["via", "relay"], ["sessionId", "at44_other"]]] call EEM_fnc_dispatchMsg;
        private _relay44 = missionNamespace getVariable ["EEM_lastSent", "x"];
        private _sidR44 = missionNamespace getVariable ["EEM_sessionId", ""];
        _sv44 call _back4x;
        call _resume4x;
        private _common = {
            params ["_m", "_kind"];
            ((_m getOrDefault ["kind", ""]) isEqualTo _kind) && {((_m getOrDefault ["caps", []]) isEqualTo ["frag"])} && {((_m getOrDefault ["clientId", ""]) isEqualTo "at44-client")} && {((_m getOrDefault ["eemVersion", ""]) isEqualType "")} && {((_m getOrDefault ["name", ""]) isEqualType "")} && {((_m getOrDefault ["name", ""]) != "")}
        };
        private _okA = ((_a44 getOrDefault ["ok", false]) isEqualTo true) && {([_ja, "session.join"] call _common)} && {((_ja getOrDefault ["sessionId", ""]) isEqualTo "at44_sid")} && {((_ja getOrDefault ["since", -1]) == 44)} && {((_ja getOrDefault ["world", ""]) isEqualTo worldName)} && {!("code" in _ja)};
        private _okB = ((_b44 getOrDefault ["ok", false]) isEqualTo true) && {([_jb, "session.join"] call _common)} && {((_jb getOrDefault ["code", ""]) isEqualTo "AT44CODE")} && {((_jb getOrDefault ["password", ""]) isEqualTo "pw 44")} && {!("sessionId" in _jb)} && {((_jb getOrDefault ["since", -1]) == 0)};
        private _st44 = _jc getOrDefault ["settings", createHashMap];
        if (!(_st44 isEqualType createHashMap)) then { _st44 = createHashMap; };
        private _okC = ((_c44 getOrDefault ["ok", false]) isEqualTo true) && {([_jc, "session.create"] call _common)} && {((_jc getOrDefault ["maxPlayers", 0]) == 64)} && {((_st44 getOrDefault ["visibility", ""]) isEqualTo "private")} && {((_st44 getOrDefault ["map", ""]) isEqualTo worldName)} && {!("password" in _jc)};
        private _okD = ([_jd, "session.join"] call _common) && {((_jd getOrDefault ["sessionId", ""]) isEqualTo "at44_req")} && {((_jd getOrDefault ["since", -1]) == 44)} && {(_lis44 isEqualTo false)};
        private _okR = (_relay44 isEqualTo "") && {(_sidR44 isEqualTo "at44_req")};
        ["AT44.joinFrames", _okA && {_okB} && {_okC} && {_okD} && {_okR}, format ["byId=%1 byCode=%2 host=%3 joinRequest=%4 relayIgnored=%5 caps=%6 kinds=%7", _okA, _okB, _okC, _okD, _okR, [_ja getOrDefault ["caps", "?"], _jb getOrDefault ["caps", "?"], _jc getOrDefault ["caps", "?"], _jd getOrDefault ["caps", "?"]], [_ja getOrDefault ["kind", "?"], _jb getOrDefault ["kind", "?"], _jc getOrDefault ["kind", "?"], _jd getOrDefault ["kind", "?"]]]] call EEM_fnc_atCheck;
        true
    };

    // AT45 - a message split in fragments is reassembled before it is dispatched, never dispatched
    // as fragments. sync.ok is the probe: its handler sets EEM_lastVerifyOk and nothing else that
    // lasts. Half a message changes nothing; the second half applies it once. The two-level form
    // is checked too: an extension chunk whose content is a server frag frame.
    isNil {
        private _sv45 = ["EEM_lastVerifyOk", "EEM_syncLastOk", "EEM_syncVerifyIval", "EEM_lastFrame"] call _save4x;
        private _w1 = [createHashMapFromArray [["v", 1], ["kind", "sync.ok"], ["revision", 4545]]] call EEM_fnc_msgToJson;
        private _cut1 = floor ((count _w1) / 2);
        private _f0 = [createHashMapFromArray [["v", 1], ["kind", "frag"], ["fragId", "at45a"], ["i", 0], ["n", 2], ["part", (_w1 select [0, _cut1])]]] call EEM_fnc_msgToJson;
        private _f1 = [createHashMapFromArray [["v", 1], ["kind", "frag"], ["fragId", "at45a"], ["i", 1], ["n", 2], ["part", (_w1 select [_cut1])]]] call EEM_fnc_msgToJson;
        missionNamespace setVariable ["EEM_lastVerifyOk", -45];
        ["[" + _f0 + "]"] call EEM_fnc_onNetFrame;
        private _half45 = missionNamespace getVariable ["EEM_lastVerifyOk", 0];
        ["[" + _f1 + "]"] call EEM_fnc_onNetFrame;
        private _full45 = missionNamespace getVariable ["EEM_lastVerifyOk", 0];
        private _w2 = [createHashMapFromArray [["v", 1], ["kind", "sync.ok"], ["revision", 4546]]] call EEM_fnc_msgToJson;
        private _in2 = [createHashMapFromArray [["v", 1], ["kind", "frag"], ["fragId", "at45b"], ["i", 0], ["n", 1], ["part", _w2]]] call EEM_fnc_msgToJson;
        private _cut2 = floor ((count _in2) / 2);
        private _c0 = [createHashMapFromArray [["v", 1], ["kind", "ext.chunk"], ["id", "at45c"], ["i", 0], ["n", 2], ["d", (_in2 select [0, _cut2])]]] call EEM_fnc_msgToJson;
        private _c1 = [createHashMapFromArray [["v", 1], ["kind", "ext.chunk"], ["id", "at45c"], ["i", 1], ["n", 2], ["d", (_in2 select [_cut2])]]] call EEM_fnc_msgToJson;
        ["[" + _c0 + "," + _c1 + "]"] call EEM_fnc_onNetFrame;
        private _nested45 = missionNamespace getVariable ["EEM_lastVerifyOk", 0];
        private _left45 = missionNamespace getVariable ["EEM_frags", createHashMap];
        private _clean45 = !("frag:at45a" in _left45) && {!("frag:at45b" in _left45)} && {!("ext.chunk:at45c" in _left45)};
        _sv45 call _back4x;
        private _ok45 = (_half45 == -45) && {(_full45 == 4545)} && {(_nested45 == 4546)} && {_clean45};
        ["AT45.fragmentsBeforeDispatch", _ok45, format ["afterHalf=%1 (want -45) afterWhole=%2 (want 4545) chunkOfFrag=%3 (want 4546) noneLeft=%4", _half45, _full45, _nested45, _clean45]] call EEM_fnc_atCheck;
        true
    };

    // AT46 - the dock's action ids reach the right EEM_fnc_act* (or save*) function with a map of
    // arguments. Each call is chosen so that only the routed function can give that answer: a
    // refusal code no other action returns, or the frame it sent. In a fake connected session,
    // dry send. Not called, because their success writes the user's mission or backups or opens
    // Save As: save.sqm, save.disk, save.mission, save.backup. lobby.leave and export.history run
    // with no session, so they stop at their guard (not-in-session); that proves they are routed
    // to a function that needs a session, not which one. An unknown id is unknown-method.
    isNil {
        missionNamespace setVariable ["EEM_atDrySendAt", diag_tickTime];
        private _sv46 = ["EEM_connected", "EEM_wsUp", "EEM_sessionId", "EEM_clientId", "EEM_menuSession", "EEM_lastSent", "EEM_sentRing", "EEM_actReqId"] call _save4x;
        missionNamespace setVariable ["EEM_connected", true];
        missionNamespace setVariable ["EEM_wsUp", true];
        missionNamespace setVariable ["EEM_sessionId", "sess_at46"];
        missionNamespace setVariable ["EEM_clientId", "at46-client"];
        private _br46 = missionNamespace getVariable ["EEM_branch", "main"];
        if (!(_br46 isEqualType "")) then { _br46 = "main"; };
        // [id, args, refusal code wanted, or "" for an answer checked by the code block]
        private _rows = [
            ["lobby.create", createHashMapFromArray [["visibility", "nope"]], "bad-visibility"],
            ["lobby.join", createHashMap, "bad-request"],
            ["branch.create", createHashMapFromArray [["name", "at46b"], ["from", "elsewhere"]], "unsupported-from"],
            ["branch.merge", createHashMapFromArray [["from", "at46b"], ["into", "main"], ["strategy", "zzz"]], "bad-strategy"],
            ["branch.delete", createHashMapFromArray [["name", "main"]], "protected-branch"],
            ["snapshot.diff", createHashMapFromArray [["rev", -5]], "bad-revision"],
            ["save.restore", createHashMap, "bad-id"],
            ["safety.restore", createHashMapFromArray [["id", "nope_at46"]], "no-copy"],
            ["identity.set", createHashMap, "bad-request"],
            ["at46.nope", createHashMap, "unknown-method"]
        ];
        private _bad = [];
        {
            private _r = [(_x select 0), (_x select 1)] call EEM_fnc_panelAct;
            private _e = _r getOrDefault ["error", ""];
            if (!(((_r getOrDefault ["ok", true]) isEqualTo false) && {(_e isEqualTo (_x select 2))})) then { _bad pushBack format ["%1 gave %2", (_x select 0), _e]; };
        } forEach _rows;
        // Answers that only their function gives.
        private _sw = ["branch.switch", createHashMapFromArray [["name", _br46]]] call EEM_fnc_panelAct;
        if (!(((_sw getOrDefault ["data", createHashMap]) getOrDefault ["unchanged", false]) isEqualTo true)) then { _bad pushBack format ["branch.switch gave %1", _sw]; };
        private _sl = ["save.list", createHashMap] call EEM_fnc_panelAct;
        if (!("backups" in (_sl getOrDefault ["data", createHashMap]))) then { _bad pushBack "save.list has no backups list"; };
        private _sf = ["safety.list", createHashMap] call EEM_fnc_panelAct;
        if (!(((_sf getOrDefault ["data", createHashMap]) getOrDefault ["keep", 0]) == 5)) then { _bad pushBack "safety.list has no keep=5"; };
        private _cm = ["content.missing", createHashMap] call EEM_fnc_panelAct;
        if (!(((_cm getOrDefault ["data", createHashMap]) getOrDefault ["world", ""]) isEqualTo worldName)) then { _bad pushBack "content.missing has no world"; };
        private _ss = ["save.state", createHashMap] call EEM_fnc_panelAct;
        if (!(((_ss getOrDefault ["data", createHashMap]) getOrDefault ["session", ""]) isEqualTo "sess_at46")) then { _bad pushBack "save.state does not name the session"; };
        // Sent frames, with the caller's reqId carried through panelAct.
        missionNamespace setVariable ["EEM_lastSent", ""];
        ["snapshot.save", createHashMapFromArray [["label", "AT46"], ["reqId", "at46rq"]]] call EEM_fnc_panelAct;
        private _fs = call _sent4x;
        if (!(((_fs getOrDefault ["kind", ""]) isEqualTo "snapshot.create") && {((_fs getOrDefault ["label", ""]) isEqualTo "AT46")} && {((_fs getOrDefault ["reqId", ""]) isEqualTo "at46rq")} && {((_fs getOrDefault ["sessionId", ""]) isEqualTo "sess_at46")})) then { _bad pushBack format ["snapshot.save sent %1", missionNamespace getVariable ["EEM_lastSent", ""]]; };
        missionNamespace setVariable ["EEM_lastSent", ""];
        ["snapshot.list", createHashMap] call EEM_fnc_panelAct;
        if (!(((call _sent4x) getOrDefault ["kind", ""]) isEqualTo "snapshot.list")) then { _bad pushBack format ["snapshot.list sent %1", missionNamespace getVariable ["EEM_lastSent", ""]]; };
        missionNamespace setVariable ["EEM_lastSent", ""];
        ["snapshot.restore", createHashMapFromArray [["rev", 4646]]] call EEM_fnc_panelAct;
        private _fr = call _sent4x;
        if (!(((_fr getOrDefault ["kind", ""]) isEqualTo "snapshot.restore") && {((_fr getOrDefault ["revision", -1]) == 4646)})) then { _bad pushBack format ["snapshot.restore sent %1", missionNamespace getVariable ["EEM_lastSent", ""]]; };
        // No session: the session guard answers.
        missionNamespace setVariable ["EEM_sessionId", ""];
        missionNamespace setVariable ["EEM_menuSession", ""];
        {
            private _g = [_x, createHashMap] call EEM_fnc_panelAct;
            if (!((_g getOrDefault ["error", ""]) isEqualTo "not-in-session")) then { _bad pushBack format ["%1 gave %2", _x, _g getOrDefault ["error", "ok"]]; };
        } forEach ["lobby.leave", "export.history"];
        _sv46 call _back4x;
        ["AT46.actRouting", (count _bad) == 0, format ["checked=%1 wrong=%2", (count _rows) + 10, _bad]] call EEM_fnc_atCheck;
        true
    };

    // AT47 - panelTap records the session on the server's word: session.created sets the session
    // id and the join code bound to it, a later session.state moves the session id and leaves the
    // code with its own session, a frame with no session id changes nothing. A map without a kind
    // answers false. dockTap runs too: it leaves the AT47 invite line on the clipboard and a dock
    // note, as a real host gets them. Nothing reads them back.
    isNil {
        private _sv47 = ["EEM_sessionId", "EEM_menuSession", "EEM_listening", "EEM_joinCode", "EEM_joinCodeSid"] call _save4x;
        private _cds47 = uiNamespace getVariable ["EEM_codeDefaultSid", ""];
        private _busy47 = uiNamespace getVariable ["EEM_dockBusy", []];
        missionNamespace setVariable ["EEM_listening", true];
        private _r1 = [createHashMapFromArray [["v", 1], ["kind", "session.created"], ["sessionId", "at47_sid"], ["code", "AT47CODE"]]] call EEM_fnc_panelTap;
        private _s1 = [missionNamespace getVariable ["EEM_sessionId", ""], missionNamespace getVariable ["EEM_menuSession", ""], missionNamespace getVariable ["EEM_listening", true], missionNamespace getVariable ["EEM_joinCode", ""], missionNamespace getVariable ["EEM_joinCodeSid", ""]];
        [createHashMapFromArray [["v", 1], ["kind", "session.state"], ["sessionId", "at47_b"], ["revision", 0]]] call EEM_fnc_panelTap;
        private _s2 = [missionNamespace getVariable ["EEM_sessionId", ""], missionNamespace getVariable ["EEM_joinCode", ""], missionNamespace getVariable ["EEM_joinCodeSid", ""]];
        [createHashMapFromArray [["v", 1], ["kind", "session.state"], ["sessionId", ""], ["revision", 0]]] call EEM_fnc_panelTap;
        private _s3 = missionNamespace getVariable ["EEM_sessionId", ""];
        private _r0 = [createHashMapFromArray [["v", 1]]] call EEM_fnc_panelTap;
        _sv47 call _back4x;
        uiNamespace setVariable ["EEM_codeDefaultSid", _cds47];
        uiNamespace setVariable ["EEM_dockBusy", _busy47];
        private _ok47 = (_r1 isEqualTo true) && {(_s1 isEqualTo ["at47_sid", "at47_sid", false, "AT47CODE", "at47_sid"])} && {(_s2 isEqualTo ["at47_b", "AT47CODE", "at47_sid"])} && {(_s3 isEqualTo "at47_b")} && {(_r0 isEqualTo false)};
        ["AT47.tapRecordsSession", _ok47, format ["created=%1 then state=%2 then empty=%3 noKind=%4", _s1, _s2, _s3, _r0]] call EEM_fnc_atCheck;
        true
    };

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

    // AT37 - parking applies the attribute allowlist: a parked record must not carry an init
    // (code) attribute that would run when the class appears. A raw password over 256
    // characters is cut to 256, never trimmed.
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

    // AT38 - the prefs.set and console.open actions validate their arguments: a real boolean
    // is applied, a string is refused, an unknown console view is refused. Until 0.7.0 this
    // went through the web panel's dispatcher (panelCall), retired with the panel.
    private _svPs38 = missionNamespace getVariable ["EEM_showPeers", true];
    private _r38 = [createHashMapFromArray [["showPeers", false]]] call EEM_fnc_actPrefsSet;
    private _v38 = missionNamespace getVariable ["EEM_showPeers", true];
    [createHashMapFromArray [["showPeers", _svPs38]]] call EEM_fnc_actPrefsSet;
    private _c38 = [createHashMapFromArray [["view", "nope"]]] call EEM_fnc_actConsoleOpen;
    private _b38 = [createHashMapFromArray [["showPeers", "no"]]] call EEM_fnc_actPrefsSet;
    private _okRt38 = ((_r38 getOrDefault ["ok", false]) isEqualTo true) && {(_v38 isEqualTo false)} && {((_c38 getOrDefault ["error", ""]) isEqualTo "bad-view")} && {((_b38 getOrDefault ["ok", true]) isEqualTo false)};
    ["AT38.actsValidateArgs", _okRt38, format ["prefs=%1 after=%2 badView=%3 badPref=%4", _r38 getOrDefault ["ok", "?"], _v38, _c38 getOrDefault ["error", "?"], _b38 getOrDefault ["ok", "?"]]] call EEM_fnc_atCheck;

    // AT39 - live edit stream. A synthetic live.state frame populates the ghost list without
    // moving the local entity, 'end' clears it, and a ghost not refreshed for 1.5 s is swept.
    // Outgoing shape: at most 32 items, phase kept, junk dropped. Live state is restored.
    private _svG39 = missionNamespace getVariable ["EEM_ghosts", createHashMap];
    private _svCid39 = missionNamespace getVariable ["EEM_clientId", ""];
    private _svU39 = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    missionNamespace setVariable ["EEM_ghosts", createHashMap];
    missionNamespace setVariable ["EEM_clientId", "at39-me"];
    // Its own object: a clean scene has none to borrow.
    private _obj39 = create3DENEntity ["Object", "B_Soldier_F", [39] call EEM_fnc_atPos];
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
        ["AT39c.localEntityUntouched", false, "create3DENEntity returned nothing", "no test object could be created"] call EEM_fnc_atCheck;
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
    if (!isNull _obj39) then { delete3DENEntities [_obj39]; };

    // AT40 - launch intent, server address, per-process id.
    // 40a URL gate; 40b a hostile intent is cut down field by field; 40c one client id per
    // process, not from the profile; 40d a down socket refuses an action with a visible error;
    // 40e session.created without an `ok` field (older servers) still records the session.
    private _okU40 = ([("ws://192.168.1.20:8090")] call EEM_fnc_urlValid) && {([("wss://eem.example.org/ws")] call EEM_fnc_urlValid)} && {(!([("http://x.y:80")] call EEM_fnc_urlValid))} && {(!([("ws://a b:80")] call EEM_fnc_urlValid))} && {(!([("ws://x:1/""q")] call EEM_fnc_urlValid))} && {(!([("")] call EEM_fnc_urlValid))};
    ["AT40a.urlValid", _okU40, "ws/wss accepted; http, space, quote and empty refused"] call EEM_fnc_atCheck;

    private _raw40 = "{""v"":1,""role"":""join"",""serverUrl"":""ws://10.0.0.5:8090"",""code"":""ABC123"",""name"":""Alice"",""color"":""#33ccff"",""world"":""Stratis"",""autoEden"":true}";
    private _i40 = [_raw40] call EEM_fnc_intentParse;
    private _okI40 = ((_i40 getOrDefault ["role", ""]) == "join") && {((_i40 getOrDefault ["code", ""]) == "ABC123")} && {((_i40 getOrDefault ["serverUrl", ""]) == "ws://10.0.0.5:8090")} && {((_i40 getOrDefault ["world", ""]) == "Stratis")} && {((_i40 getOrDefault ["autoEden", false]) isEqualTo true)};
    private _bad40 = "{""role"":""host"",""serverUrl"":""ftp://evil"",""sessionId"":""sess_1;drop"",""code"":""ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEF"",""world"":""../x"",""color"":""red"",""autoEden"":false}";
    private _b40 = [_bad40] call EEM_fnc_intentParse;
    private _okB40 = (!("serverUrl" in _b40)) && {(!("sessionId" in _b40))} && {(!("code" in _b40))} && {(!("world" in _b40))} && {(!("color" in _b40))} && {((_b40 getOrDefault ["autoEden", true]) isEqualTo false)} && {((_b40 getOrDefault ["role", ""]) == "host")};
    // http is the browser's spelling of a ws address (fn_urlNormal): converted, not dropped.
    private _okH40 = (([("{""role"":""host"",""serverUrl"":""http://10.0.0.5:8090/v1/health""}")] call EEM_fnc_intentParse) getOrDefault ["serverUrl", ""]) isEqualTo "ws://10.0.0.5:8090";
    private _n40 = [("[1,2]")] call EEM_fnc_intentParse;
    private _g40 = [("not json")] call EEM_fnc_intentParse;
    ["AT40b.intentParse", _okI40 && {_okB40} && {_okH40} && {((count _n40) == 0)} && {((count _g40) == 0)}, format ["good=%1 hostileDropped=%2 array=%3 garbage=%4 http converted=%5", _okI40, _okB40, count _n40, count _g40, _okH40]] call EEM_fnc_atCheck;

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

    // AT89 - pings: validation and local display state (no network, no sound, no toast).
    // 89a: a good ping.state is kept, in the sender's colour, with a ~8 s lifetime.
    // 89b: a malformed one is dropped, the 6th ping of a member evicts the 1st.
    // 89c: the map overlay resolves a member (grey when on another branch); a second send
    // within 1 s is refused locally. The locals still carry 90, the number these cases had.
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
    ["AT89a.pingKept", _okA90, format ["n=%1 life=%2", count _l90, _life90]] call EEM_fnc_atCheck;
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
    ["AT89b.pingBounds", (_nBad90 == 1) && {(count _mine90) == 5} && {(_first90 isEqualTo [2, 2, 0])}, format ["afterBad=%1 mine=%2 oldest=%3", _nBad90, count _mine90, _first90]] call EEM_fnc_atCheck;
    // AT89d - Eden's right-click menu has "Ping here", and it pings the clicked point, not the cursor
    // (which is over the menu entry by then). The menu's own variable is put back afterwards.
    private _ctx89 = configFile >> "display3DEN" >> "ContextMenu" >> "Items";
    private _ctxIn89 = "EEM_CtxPing" in (getArray (_ctx89 >> "items"));
    private _ctxAct89 = getText (_ctx89 >> "EEM_CtxPing" >> "action");
    private _menuWas89 = [uiNamespace getVariable "bis_fnc_3DENEntityMenu_data"];
    uiNamespace setVariable ["bis_fnc_3DENEntityMenu_data", [[1234, 5678, 9], objNull]];
    uiNamespace setVariable ["EEM_pingPlacedAt", []];
    ["pingMenu"] call EEM_fnc_dockAct;
    private _at89 = uiNamespace getVariable ["EEM_pingPlacedAt", []];
    uiNamespace setVariable ["bis_fnc_3DENEntityMenu_data", _menuWas89 select 0];
    uiNamespace setVariable ["EEM_pingPlacedAt", nil];
    ["AT89d.pingFromMenu", _ctxIn89 && {(_ctxAct89 find "pingMenu") >= 0} && {_at89 isEqualTo [1234, 5678, 0]}, format ["inMenu=%1 action=%2 pingedAt=%3", _ctxIn89, _ctxAct89, _at89]] call EEM_fnc_atCheck;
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
    ["AT89c.mapAndSend", _okC90 && {(_sent90 isEqualTo false)}, format ["map=%1 sentWithinRateLimit=%2", _md90, _sent90]] call EEM_fnc_atCheck;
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

    // AT51 - outbound capture of a mission attribute (Cfg3DEN >> Mission >> Scenario >>
    // IntelBriefingName).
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

    // AT52 - an in-place class change yields entity.type (makeUpdateOps, pure diff). The swap is
    // written as the Attributes dialog does (ItemClass); set3DENObjectType alone leaves the class
    // unchanged, and is tried second so the log shows which form this build honours.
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
    // Eden replaces the object on a class change: the old id stops resolving and the old handle
    // keeps the old type. The replacement is the new entry of all3DENEntities select 0.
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
        // id, the live scene holds the new one -> one entity.type for the old uuid,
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
        // applyType (remote entity.type) re-registers the same uuid on the new Eden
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

    // AT60..AT64 - groups, waypoints, markers, triggers: identity, kind, links, extension
    // attributes, no echo. Local capture only; every entity created here is deleted again.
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
    ["AT60c.groupAttrsRead", ((count _ext60) > 0), format ["ext=%1", _ext60]] call EEM_fnc_atCheck;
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
    // Only the binary form (group create3DENEntity ["Waypoint", class, position]) works; the
    // unary and [group, ...] forms do not. Each class is tried and logged with the waypoint count
    // (all3DENEntities index 4); a create that returns nothing but adds an entry still counts.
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
        ["AT61b.waypointLinkKeyed", _wh61, format ["waypoint=%1 group=%2 links=%3", _wu61, _gu60, count _ck61]] call EEM_fnc_atCheck;
        _w61 set3DENAttribute ["completionRadius", 77];
        private _s61b = call EEM_fnc_snapshotLocal;
        private _wr61b = _s61b getOrDefault [(str _wid61), []];
        private _wo61 = [];
        if (((count _wr61) >= 5) && {((count _wr61b) >= 5)}) then { _wo61 = ["t", _wr61, _wr61b] call EEM_fnc_makeUpdateOps; };
        private _wkeys61 = [];
        { _wkeys61 pushBack ((_x get "payload") getOrDefault ["key", ""]); } forEach _wo61;
        // Judged only when Eden took the write: the case is the capture, not the attribute.
        private _cr61 = [_w61, "completionRadius"] call EEM_fnc_getAttr;
        private _skip61c = "";
        if (!(_cr61 isEqualTo 77)) then { _skip61c = format ["completionRadius did not read back 77 (%1)", _cr61]; };
        ["AT61c.waypointAttrOp", ("x.completionRadius" in _wkeys61), format ["op keys=%1", _wkeys61], _skip61c] call EEM_fnc_atCheck;
        private _s61c = call EEM_fnc_snapshotLocal;
        private _wr61c = _s61c getOrDefault [(str _wid61), []];
        private _wo61c = [];
        if (((count _wr61b) >= 5) && {((count _wr61c) >= 5)}) then { _wo61c = ["t", _wr61b, _wr61c] call EEM_fnc_makeUpdateOps; };
        ["AT61d.waypointNoEcho", ((count _wr61c) >= 5) && {((count _wo61c) == 0)}, format ["ops on a second pass=%1", count _wo61c]] call EEM_fnc_atCheck;
        // The create op must carry the group uuid, and the apply path must rebuild a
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
        ["AT61f.remoteWaypointApplied", ([_re61] call EEM_fnc_entAlive) && {(_na61 == (_nb61 + 1))}, format ["waypoints %1->%2 resolved=%3", _nb61, _na61, [_re61] call EEM_fnc_entAlive]] call EEM_fnc_atCheck;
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
        private _tx62 = [_m62, "text"] call EEM_fnc_getAttr;
        private _skip62b = "";
        if (!(_tx62 isEqualTo "EEM at62")) then { _skip62b = format ["the marker text did not read back (%1)", _tx62]; };
        ["AT62b.markerTextOp", ("x.text" in _mkeys62), format ["op keys=%1", _mkeys62], _skip62b] call EEM_fnc_atCheck;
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
        ["AT63a.triggerKind", (_tk63 == "Trigger"), format ["catIndex=%1 kind=%2 (EEM_kindsList assumes triggers at 2)", _tci63, _tk63]] call EEM_fnc_atCheck;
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
        private _tx63 = [_t63, "text"] call EEM_fnc_getAttr;
        private _skip63c = "";
        if (!(_tx63 isEqualTo "EEM at63")) then { _skip63c = format ["the trigger text did not read back (%1)", _tx63]; };
        ["AT63c.triggerTextOp", ("x.text" in _tkeys63), format ["op keys=%1", _tkeys63], _skip63c] call EEM_fnc_atCheck;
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
    // By name, not count: 0.4.6 added the virtual "leader" (Group) and "crew" (Object) entries.
    private _sn64 = _sp64 apply { _x select 0 };
    private _sn64o = _sp64o apply { _x select 0 };
    ["AT64b.extSpec", (_sn64 isEqualTo ["groupID", "combatMode", "behaviour", "formation", "speedMode", "leader"]) && {((count _sp64t) > 5)} && {(_sp64o isEqualTo [["crew", false]])}, format ["group=%1 trigger=%2 object=%3", _sn64, count _sp64t, _sn64o]] call EEM_fnc_atCheck;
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
    // "default" or an empty clientId. Captured through the EEM_lastSent / EEM_sentRing hook of
    // fn_extCall; no server needed.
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
    ["log", _atStart, "after AT65"] call EEM_fnc_atState;

    // AT295-AT296: detached join and the Open-Eden-at-start plan (fn_atDetach).
    // AT70-AT76: generic attribute sync, code gate, paste, resync (fn_atSync).
    [] call EEM_fnc_atDetach;
    [] call EEM_fnc_atSync;
    ["log", _atStart, "after atDetach + atSync"] call EEM_fnc_atState;
    // AT330-AT336: private sessions, code after a kick, kept out, refusals, list tokens (fn_atPrivate).
    [] call EEM_fnc_atPrivate;
    // AT340-AT346: Import session, the file read and every warning before an import (fn_atSessFile).
    [] call EEM_fnc_atSessFile;

    // AT77-AT88 (fn_atAction) run near the end, called in this thread: see below.
    missionNamespace setVariable ["EEM_atActionDone", false];

    // AT90-AT92: auto-save setting, auto-save tick, export outside a session (fn_atSaves).
    [] call EEM_fnc_atSaves;

    // AT95-AT101, then most later blocks (fn_atCoverage calls them, see its header).
    [] call EEM_fnc_atCoverage;
    ["log", _atStart, "after atSaves + atCoverage"] call EEM_fnc_atState;

    // AT128-AT134: mission change, seed, official DLC, handler generation, extension message (fn_atMission).
    [] call EEM_fnc_atMission;

    // AT135-AT136: copy on this PC, slug and save decision (fn_atLocalCopy).
    [] call EEM_fnc_atLocalCopy;
    // AT137-AT140: host leaving, reference copy, missing mods (fn_atHostGone).
    [] call EEM_fnc_atHostGone;
    ["log", _atStart, "after atMission + atLocalCopy + atHostGone"] call EEM_fnc_atState;

    // Summary. Wait for the spawned dock cases first, or their results land after DONE and
    // outside the tally.
    private _t = diag_tickTime;
    waitUntil {
        diag_tickTime - _t > 60 || {(missionNamespace getVariable ["EEM_atDialogDone", false])};
    };
    if (!(missionNamespace getVariable ["EEM_atDialogDone", false])) then {
        ["AT12.dock", false, "dock test did not finish within 60s"] call EEM_fnc_atCheck;
    };
    // AT77-AT88: the user's path (Eden actions and engine events, then the pump). Called, not
    // spawned, and only once the dock cases are done: its fake session (sess_at77) must not
    // overlap any other block (the 0.6.0 run: AT91b, AT92a and AT131 skipped "in a session").
    // It saves and restores every variable it touches.
    [] call EEM_fnc_atAction;
    private _t2 = diag_tickTime;
    waitUntil {
        diag_tickTime - _t2 > 120 || {(missionNamespace getVariable ["EEM_atActionDone", false])};
    };
    if (!(missionNamespace getVariable ["EEM_atActionDone", false])) then {
        ["AT77.actionPath", false, "the action-path cases did not finish within 120s"] call EEM_fnc_atCheck;
    };
    ["log", _atStart, "after atAction"] call EEM_fnc_atState;
    // Put Eden back as it was at the start (session, language and labels, dock, profile
    // preferences, dialogs, test entities), then prove it. Sends stay record-only until after
    // the check, so nothing a restore triggers reaches a server either.
    // AT999a - every case deleted what it created, and nothing else: judged before the restore,
    // which would otherwise delete the leftovers and hide them.
    private _pre999 = ["diff", _atStart] call EEM_fnc_atState;
    private _ents999 = _pre999 select { (_x find "entities ") == 0 };
    ["AT999a.noEntityLeft", (count _ents999) == 0, format ["%1", _ents999]] call EEM_fnc_atCheck;
    private _nDel = ["restore", _atStart] call EEM_fnc_atState;
    uiSleep 1;
    private _left999 = ["diff", _atStart] call EEM_fnc_atState;
    ["AT999.cleanState", (count _left999) == 0, format ["differences from the start=%1 test entities deleted by the restore=%2", _left999, _nDel]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_atDrySendAt", -1];
    private _p = missionNamespace getVariable ["EEM_atPass", 0];
    private _f = missionNamespace getVariable ["EEM_atFail", 0];
    private _fn = missionNamespace getVariable ["EEM_atFailNames", []];
    private _sk = missionNamespace getVariable ["EEM_atSkipNames", []];
    diag_log text format ["[EEM-AT] DONE pass=%1 fail=%2 skip=%3 failed=%4 skipped=%5", _p, _f, count _sk, _fn, _sk];
    systemChat format ["[EEM-AT] DONE pass=%1 fail=%2", _p, _f];
    };
