    // Autotest cases AT77-AT88: edits made the way Eden makes them (set3DENAttribute,
    // do3DENAction), then checked in what the capture pump sent (EEM_myOps, EEM_sentRing)
    // and replayed on a second entity through applyRemoteOp, the receive path of a peer.
    // Calling the capture functions directly proves nothing about the wiring (AGENTS.md §4.11).
    // A missing precondition (e.g. an Eden action ignored without focus) is a SKIP; a held
    // precondition with no op is a FAIL. Called (not spawned) by fn_autotest from its
    // scheduled thread, so the fake session below never overlaps another block: in the 0.6.0
    // run it was spawned and sess_at77 was still set while AT89-AT152 ran (AT91b, AT92a and
    // AT131 skipped "in a session"). Every variable it touches is saved here and put back at
    // the end (copies, not references). Sets EEM_atActionDone.
    private _made = [];
    private _names = ["EEM_joined", "EEM_sessionId", "EEM_connected", "EEM_wsUp", "EEM_sentRing", "EEM_rebaselinePending", "EEM_lastApplied", "EEM_myOps", "EEM_redoStack", "EEM_genBase", "EEM_wpOrderStore", "EEM_captureTimer", "EEM_captureSuspendUntil", "EEM_genSweepLeft", "EEM_parkedCrew", "EEM_remoteGroups"];
    private _saved = [];
    {
        private _sv = missionNamespace getVariable _x;
        if (isNil "_sv") then {
            _saved pushBack [_x, nil];
        } else {
            if ((_sv isEqualType []) || {(_sv isEqualType createHashMap)}) then { _sv = +_sv; };
            _saved pushBack [_x, _sv];
        };
    } forEach _names;

    // Waits until the apply queue is empty (3 s at most), then a little more for the pump.
    // uiSleep: sleep can stand still in Eden while frames run (AGENTS.md 4.27).
    private _settle = {
        private _t0 = diag_tickTime;
        waitUntil {
            uiSleep 0.05;
            ((count (missionNamespace getVariable ["EEM_applyQueue", []])) == 0) || {(diag_tickTime - _t0) > 3}
        };
        uiSleep 0.3;
    };
    // A registered entity whose attributes are already adopted as the baseline.
    private _mk = {
        params ["_cls", "_idx"];
        private _e = objNull;
        private _u = call EEM_fnc_newUuid;
        isNil {
            _e = create3DENEntity ["Object", _cls, [_idx] call EEM_fnc_atPos];
            if (!isNull _e) then {
                [_u, get3DENEntityID _e] call EEM_fnc_registerEntity;
                [_e, "Object", _cls, _u] call EEM_fnc_genForCreate;
                missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
                call EEM_fnc_connRebase;
            };
        };
        [_e, _u]
    };
    private _arm = {
        missionNamespace setVariable ["EEM_myOps", []];
        missionNamespace setVariable ["EEM_sentRing", []];
        missionNamespace setVariable ["EEM_captureSuspendUntil", 0];
    };
    // First captured op of a type (and key / entity when given), or an empty map.
    private _opFor = {
        params ["_type", "_key", "_uuid"];
        private _r = createHashMap;
        {
            if ((_x getOrDefault ["type", ""]) isEqualTo _type) then {
                private _pl = _x getOrDefault ["payload", createHashMap];
                private _kOk = ((_key == "") || {((_pl getOrDefault ["key", ""]) isEqualTo _key)});
                private _uOk = ((_uuid == "") || {((_x getOrDefault ["entityId", ""]) isEqualTo _uuid)});
                if (_kOk && {_uOk}) then { _r = _x; };
            };
        } forEach (missionNamespace getVariable ["EEM_myOps", []]);
        _r
    };
    private _ringHas = {
        params ["_needle"];
        private _hit = false;
        { if (_needle in _x) then { _hit = true; }; } forEach (missionNamespace getVariable ["EEM_sentRing", []]);
        _hit
    };
    // What another client does with an op: applyRemoteOp on a copy aimed at _uuid.
    private _peer = {
        params ["_op", "_uuid"];
        private _c = +_op;
        _c set ["operationId", call EEM_fnc_newOpId];
        _c set ["clientId", "AT77_PEER"];
        _c set ["entityId", _uuid];
        _c set ["revision", (missionNamespace getVariable ["EEM_lastApplied", 0]) + 1];
        isNil { [_c] call EEM_fnc_applyRemoteOp; };
        call _settle;
    };
    // Never nil: a nil read into a local throws on its next use (line 137 in the 0.6.0 run).
    // "<none>" is a string, so isEqualType [] / 0 checks on it stay false.
    private _valOf = {
        params ["_op"];
        (_op getOrDefault ["payload", createHashMap]) getOrDefault ["value", "<none>"]
    };

    // The pump only captures in a joined session; nothing is connected, the extension just queues.
    missionNamespace setVariable ["EEM_joined", true];
    missionNamespace setVariable ["EEM_sessionId", "sess_at77"];
    missionNamespace setVariable ["EEM_connected", true];
    missionNamespace setVariable ["EEM_wsUp", true];
    missionNamespace setVariable ["EEM_rebaselinePending", false];
    call _settle;

    private _pa = ["B_Soldier_F", 30] call _mk;
    private _src = _pa select 0;
    private _usrc = _pa select 1;
    private _pb = ["B_Soldier_F", 31] call _mk;
    private _twin = _pb select 0;
    private _utwin = _pb select 1;
    _made pushBack _src;
    _made pushBack _twin;
    uiSleep 1;

    // AT77 - an attribute edit (what the Attributes dialog OK does) reaches the wire.
    call _arm;
    _src set3DENAttribute ["skill", 0.77];
    private _keep77 = [_src, "skill", -1] call EEM_fnc_attrOr;
    uiSleep 1.5;
    private _op77 = ["entity.attribute", "a.skill", _usrc] call _opFor;
    private _v77 = [_op77] call _valOf;
    private _em77 = ((count _op77) > 0) && {(_v77 isEqualType 0)} && {((abs (_v77 - 0.77)) < 0.01)};
    private _sent77 = ["a.skill"] call _ringHas;
    // A "b" case without an op SKIPs when its "a" case SKIPped (same reason), else FAILs.
    private _pre77 = "";
    if (!(_keep77 isEqualType 0) || {((abs (_keep77 - 0.77)) > 0.01)}) then {
        _pre77 = "AT77a skipped: the engine did not keep the skill value";
        ["AT77a.attributeEmits", false, format ["skill reads %1 after the write", _keep77], "the engine did not keep the skill value, nothing to capture"] call EEM_fnc_atCheck;
    } else {
        ["AT77a.attributeEmits", _em77 && {_sent77}, format ["op=%1 value=%2 onWire=%3 myOps=%4", (count _op77) > 0, _v77, _sent77, count (missionNamespace getVariable ["EEM_myOps", []])]] call EEM_fnc_atCheck;
    };
    if ((count _op77) > 0) then {
        [_op77, _utwin] call _peer;
        private _tw77 = [_twin, "skill", -1] call EEM_fnc_attrOr;
        ["AT77b.attributeAppliedOnPeer", (_tw77 isEqualType 0) && {((abs (_tw77 - 0.77)) < 0.01)}, format ["twin skill=%1", _tw77]] call EEM_fnc_atCheck;
    } else {
        ["AT77b.attributeAppliedOnPeer", false, "no op was captured, nothing to apply", _pre77] call EEM_fnc_atCheck;
    };

    // AT78 - equipment: a helmet change written the way the Arsenal OK button writes it.
    // Eden has no "unitLoadout" attribute (fn_attrOr): set3DENAttribute on it is a no-op, and
    // H_HelmetB is already the B_Soldier_F helmet, so the 0.6.0 run changed nothing. The new
    // helmet differs from the current one and from AT85's H_HelmetSpecB.
    call _arm;
    private _ld78 = getUnitLoadout _src;
    private _was78 = "";
    if ((count _ld78) > 6) then { _was78 = _ld78 select 6; };
    private _helmet = "H_HelmetB_light";
    if (_was78 isEqualTo _helmet) then { _helmet = "H_Cap_red"; };
    if ((count _ld78) > 6) then { _ld78 set [6, _helmet]; };
    _src setUnitLoadout _ld78;
    save3DENInventory [_src];
    private _now78 = getUnitLoadout _src;
    private _nh78 = "?";
    if ((count _now78) > 6) then { _nh78 = _now78 select 6; };
    private _kept78 = (_nh78 isEqualTo _helmet);
    uiSleep 1.5;
    private _via78 = "history";
    private _op78 = ["entity.attribute", "a.unitLoadout", _usrc] call _opFor;
    // No op from the write alone: close the Arsenal the way it closes (AT85 tests the hook itself).
    if ((count _op78) == 0) then {
        _via78 = "arsenalClosed";
        [missionNamespace, "arsenalClosed", [displayNull, false]] call BIS_fnc_callScriptedEventHandler;
        uiSleep 1.5;
        _op78 = ["entity.attribute", "a.unitLoadout", _usrc] call _opFor;
    };
    private _v78 = [_op78] call _valOf;
    private _em78 = ((count _op78) > 0) && {(_v78 isEqualType [])} && {((count _v78) > 6)} && {((_v78 select 6) isEqualTo _helmet)};
    private _pre78 = "";
    if (!_kept78) then {
        _pre78 = "AT78a skipped: the engine did not apply the loadout";
        ["AT78a.equipmentEmits", false, format ["setUnitLoadout did not change the unit: helmet %1 -> %2, wanted %3", _was78, _nh78, _helmet], "the engine did not apply the loadout, nothing to capture"] call EEM_fnc_atCheck;
    } else {
        private _h78 = "?";
        if (_v78 isEqualType []) then { if ((count _v78) > 6) then { _h78 = _v78 select 6; }; };
        ["AT78a.equipmentEmits", _em78, format ["op=%1 helmet %2 -> %3 sent=%4 via=%5", (count _op78) > 0, _was78, _helmet, _h78, _via78]] call EEM_fnc_atCheck;
    };
    if ((count _op78) > 0) then {
        [_op78, _utwin] call _peer;
        private _tl78 = getUnitLoadout _twin;
        private _ht78 = "?";
        if ((count _tl78) > 6) then { _ht78 = _tl78 select 6; };
        ["AT78b.equipmentAppliedOnPeer", ((count _tl78) > 6) && {((_tl78 select 6) isEqualTo _helmet)}, format ["twin helmet=%1", _ht78]] call EEM_fnc_atCheck;
    } else {
        ["AT78b.equipmentAppliedOnPeer", false, "no op was captured, nothing to apply", _pre78] call EEM_fnc_atCheck;
    };

    // AT79 - vehicle appearance: a texture slot set the way the garage does.
    private _pv = ["Sign_Sphere10cm_F", 32] call _mk;
    private _veh = _pv select 0;
    private _uveh = _pv select 1;
    private _pw = ["Sign_Sphere10cm_F", 33] call _mk;
    private _vtw = _pw select 0;
    private _uvtw = _pw select 1;
    _made pushBack _veh;
    _made pushBack _vtw;
    private _tex = "#(rgb,8,8,3)color(0.9,0.1,0.1,1)";
    uiSleep 1;
    call _arm;
    _veh set3DENAttribute ["ObjectTextureCustom0", _tex];
    private _tk79 = [_veh, "ObjectTextureCustom0", []] call EEM_fnc_attrOr;
    uiSleep 1.5;
    private _op79 = ["entity.attribute", "a.ObjectTextureCustom0", _uveh] call _opFor;
    private _v79 = [_op79] call _valOf;
    private _pre79 = "";
    if (!(_tk79 isEqualTo _tex)) then {
        _pre79 = "AT79a skipped: no ObjectTextureCustom0 attribute on this object";
        ["AT79a.appearanceEmits", false, format ["texture slot reads %1", _tk79], "this object has no ObjectTextureCustom0 attribute here, nothing to capture"] call EEM_fnc_atCheck;
    } else {
        ["AT79a.appearanceEmits", ((count _op79) > 0) && {(_v79 isEqualTo _tex)}, format ["op=%1 value=%2", (count _op79) > 0, _v79]] call EEM_fnc_atCheck;
    };
    if ((count _op79) > 0) then {
        [_op79, _uvtw] call _peer;
        private _t79 = [_vtw, "ObjectTextureCustom0", []] call EEM_fnc_attrOr;
        ["AT79b.appearanceAppliedOnPeer", (_t79 isEqualTo _tex), format ["twin texture=%1", _t79]] call EEM_fnc_atCheck;
    } else {
        ["AT79b.appearanceAppliedOnPeer", false, "no op was captured, nothing to apply", _pre79] call EEM_fnc_atCheck;
    };

    // AT80 - group edit: the callsign of the unit's group.
    private _grp = group _src;
    private _ug80 = "";
    if (!isNull _grp) then { _ug80 = [get3DENEntityID _grp] call EEM_fnc_uuidOfEden; };
    call _arm;
    if ((isNull _grp) || {(_ug80 == "")}) then {
        ["AT80a.groupEditEmits", false, format ["group=%1 uuid=%2", _grp, _ug80], "the unit's group is not an Eden group entity here"] call EEM_fnc_atCheck;
        ["AT80b.groupEditAppliedOnPeer", false, "no group", "no group entity"] call EEM_fnc_atCheck;
    } else {
        _grp set3DENAttribute ["groupID", "AT77GRP"];
        private _gid80 = groupId _grp;
        uiSleep 1.5;
        private _op80 = ["entity.attribute", "x.groupID", _ug80] call _opFor;
        private _v80 = [_op80] call _valOf;
        private _pre80 = "";
        if (!(_gid80 isEqualTo "AT77GRP")) then {
            _pre80 = "AT80a skipped: the engine did not keep the callsign";
            ["AT80a.groupEditEmits", false, format ["groupId reads %1", _gid80], "the engine did not keep the callsign, nothing to capture"] call EEM_fnc_atCheck;
        } else {
            ["AT80a.groupEditEmits", ((count _op80) > 0) && {(_v80 isEqualTo "AT77GRP")}, format ["op=%1 value=%2", (count _op80) > 0, _v80]] call EEM_fnc_atCheck;
        };
        private _gt80 = group _twin;
        private _ugt80 = "";
        if (!isNull _gt80) then { _ugt80 = [get3DENEntityID _gt80] call EEM_fnc_uuidOfEden; };
        // On one PC both groups are BLUFOR and the source already holds AT77GRP. The 0.6.0 run
        // applied AT77GRP to the twin and it kept Alpha 1-2: most likely the engine refuses a
        // callsign another group of the side holds (not measured yet; fn_extWrite logs it).
        // The twin gets its own value; on a real peer only one group carries the callsign.
        if (((count _op80) > 0) && {(_ugt80 != "")}) then {
            private _c80 = +_op80;
            private _p80 = +(_op80 getOrDefault ["payload", createHashMap]);
            _p80 set ["value", "AT80TWIN"];
            _c80 set ["payload", _p80];
            [_c80, _ugt80] call _peer;
            private _tw80 = groupId _gt80;
            ["AT80b.groupEditAppliedOnPeer", (_tw80 isEqualTo "AT80TWIN"), format ["twin group id=%1 (want AT80TWIN) source group id=%2", _tw80, groupId _grp]] call EEM_fnc_atCheck;
        } else {
            ["AT80b.groupEditAppliedOnPeer", false, format ["no op (%1) or no twin group (%2)", (count _op80) > 0, _ugt80], _pre80] call EEM_fnc_atCheck;
        };
    };

    // AT81 - Ctrl+C / Ctrl+Shift+V through the Eden actions. The 0.6.0 run called
    // do3DENAction "Copy" / "Paste", which are not Eden actions: the Edit menu of
    // display3DEN names them CopyUnit, CutUnit, PasteUnit (at the cursor), PasteItems and
    // PasteUnitOrig (at the original position). PasteUnitOrig needs no cursor over terrain.
    // The variable name is unique in Eden, so the copy is checked on skill, which is not.
    _src set3DENAttribute ["skill", 0.41];
    uiSleep 1;
    call _arm;
    private _before81 = all3DENEntities select 0;
    set3DENSelected [_src];
    private _h81 = missionNamespace getVariable ["EEM_histEvents", 0];
    private _s81 = missionNamespace getVariable ["EEM_selEvents", 0];
    private _w81 = missionNamespace getVariable ["EEM_countWatchArms", 0];
    do3DENAction "CopyUnit";
    do3DENAction "PasteUnitOrig";
    uiSleep 0.5;
    private _new81 = (all3DENEntities select 0) select { !(_x in _before81) };
    // The run 4 (11:28) paste was never captured by itself: wait for the create (at most 8 s),
    // then say which event armed it (history, selection, or the count watch of fn_captureTick).
    private _t81w = diag_tickTime;
    if ((count _new81) > 0) then {
        waitUntil {
            uiSleep 0.25;
            private _uw = [get3DENEntityID (_new81 select 0)] call EEM_fnc_uuidOfEden;
            ((_uw != "") && {(count (["entity.create", "", _uw] call _opFor)) > 0}) || {(diag_tickTime - _t81w) > 8}
        };
    };
    diag_log text format ["[EEM-AT] AT81 measure: PasteUnitOrig new objects=%1 create after %2 s; events since the paste: history=%3 selection=%4 countWatch=%5", _new81 apply { typeOf _x }, (round ((diag_tickTime - _t81w) * 10)) / 10, (missionNamespace getVariable ["EEM_histEvents", 0]) - _h81, (missionNamespace getVariable ["EEM_selEvents", 0]) - _s81, (missionNamespace getVariable ["EEM_countWatchArms", 0]) - _w81];
    uiSleep 0.5;
    // skill as the paste's own create carries it, or as the attribute op that follows when
    // fn_genForCreate's bound (100 attributes, 8000 JSON characters) left it out.
    private _skillOf = {
        params ["_u", "_attrs"];
        private _v = _attrs getOrDefault ["a.skill", -1];
        if (!(_v isEqualType 0) || {(_v < 0)}) then {
            private _sop = ["entity.attribute", "a.skill", _u] call _opFor;
            _v = [_sop] call _valOf;
        };
        _v
    };
    if ((count _new81) == 0) then {
        ["AT81a.pasteEmitsCreate", false, "CopyUnit then PasteUnitOrig created nothing", "Eden pasted nothing from a script in this session"] call EEM_fnc_atCheck;
        ["AT81b.pasteAppliedOnPeer", false, "nothing pasted", "nothing pasted"] call EEM_fnc_atCheck;
    } else {
        private _pn81 = _new81 select 0;
        _made append _new81;
        private _un81 = [get3DENEntityID _pn81] call EEM_fnc_uuidOfEden;
        private _op81 = ["entity.create", "", _un81] call _opFor;
        private _pl81 = _op81 getOrDefault ["payload", createHashMap];
        private _at81 = _pl81 getOrDefault ["attrs", createHashMap];
        private _gen81 = (keys _at81) select { (_x select [0, 2]) == "a." };
        private _sk81 = [_un81, _at81] call _skillOf;
        private _skOk81 = (_sk81 isEqualType 0) && {((abs (_sk81 - 0.41)) < 0.01)};
        // A fresh identity: the copy never reuses the source's uuid.
        ["AT81a.pasteEmitsCreate", ((count _op81) > 0) && {(_un81 != "")} && {(_un81 != _usrc)} && {((_pl81 getOrDefault ["class", ""]) isEqualTo "B_Soldier_F")} && _skOk81 && {(["entity.create"] call _ringHas)}, format ["uuid=%1 op=%2 class=%3 skill=%4 name=%5 generic=%6", _un81, (count _op81) > 0, _pl81 getOrDefault ["class", "?"], _sk81, _at81 getOrDefault ["name", "?"], count _gen81]] call EEM_fnc_atCheck;
        private _ufresh81 = call EEM_fnc_newUuid;
        if ((count _op81) > 0) then {
            private _c81 = +_op81;
            private _pp81 = +_pl81;
            _pp81 set ["position", [31] call EEM_fnc_atPos];
            _c81 set ["payload", _pp81];
            [_c81, _ufresh81] call _peer;
            private _sop81 = ["entity.attribute", "a.skill", _un81] call _opFor;
            if ((count _sop81) > 0) then { [_sop81, _ufresh81] call _peer; };
            private _pe81 = [_ufresh81] call EEM_fnc_edenOfUuid;
            if (!isNull _pe81) then { _made pushBack _pe81; };
            // A real sender follows its create with the Group link; this simulated one does not, so
            // the unit's auto group stayed pending and, 10 s later, captureDiff announced it as a
            // local create between AT83's Undo and Redo, which cleared the redo stack (RPT
            // 2026-12-08 13:44). Hand the group the sender's identity the way that link would.
            // Same path as the link: a wanted group, then applyConnAdd (adopt + link baseline).
            if (!isNull _pe81) then {
                private _gu81 = call EEM_fnc_newUuid;
                private _w81 = missionNamespace getVariable ["EEM_groupWants", createHashMap];
                _w81 set [_gu81, [diag_tickTime, createHashMap]];
                missionNamespace setVariable ["EEM_groupWants", _w81];
                [createHashMapFromArray [["connection", "Group"], ["from", _ufresh81], ["to", _gu81]]] call EEM_fnc_applyConnAdd;
                _w81 = missionNamespace getVariable ["EEM_groupWants", createHashMap];
                private _ad81 = !(_gu81 in _w81);
                if (!_ad81) then { _w81 deleteAt _gu81; missionNamespace setVariable ["EEM_groupWants", _w81]; };
                diag_log text format ["[EEM-AT] AT81b: Group link to %1 applied, group adopted=%2 (a want left over is dropped)", _gu81, _ad81];
            };
            private _ps81 = -1;
            if (!isNull _pe81) then { _ps81 = [_pe81, "skill", -1] call EEM_fnc_attrOr; };
            ["AT81b.pasteAppliedOnPeer", (!isNull _pe81) && {(_ps81 isEqualType 0)} && {((abs (_ps81 - 0.41)) < 0.01)}, format ["created=%1 skill=%2", !isNull _pe81, _ps81]] call EEM_fnc_atCheck;
        } else {
            ["AT81b.pasteAppliedOnPeer", false, "no create op was captured"] call EEM_fnc_atCheck;
        };
    };
    // AT81c / AT81d - the other paste actions (Ctrl+V = PasteUnit, Edit > Paste = PasteItems)
    // paste under the mouse cursor: in an automated run it may not be over terrain, so nothing
    // pasted is a SKIP; something pasted must be captured as a create with a fresh uuid.
    {
        private _cn81 = _x select 0;
        private _act81 = _x select 1;
        call _arm;
        private _b81 = all3DENEntities select 0;
        set3DENSelected [_src];
        do3DENAction "CopyUnit";
        do3DENAction _act81;
        uiSleep 0.5;
        private _n81 = (all3DENEntities select 0) select { !(_x in _b81) };
        if ((count _n81) == 0) then {
            uiSleep 1.5;
            [_cn81, false, format ["%1 created nothing", _act81], "pastes under the mouse cursor, which is not over terrain in this run"] call EEM_fnc_atCheck;
        } else {
            _made append _n81;
            // Waits for the create op, at most 8 s. Runs 3 and 4 (2026-12-02) measured that a
            // scripted paste fires no history event: the create only left with the next edit
            // (AT82's set3DENAttribute). fn_captureTick's entity-count watch now arms it.
            private _t81 = diag_tickTime;
            private _uc81 = "";
            private _oc81 = createHashMap;
            waitUntil {
                uiSleep 0.25;
                _uc81 = [get3DENEntityID (_n81 select 0)] call EEM_fnc_uuidOfEden;
                _oc81 = ["entity.create", "", _uc81] call _opFor;
                ((_uc81 != "") && {(count _oc81) > 0}) || {(diag_tickTime - _t81) > 8}
            };
            diag_log text format ["[EEM-AT] %1 measure: %2 pasted %3 object(s), uuid=%4 create op after %5 s", _cn81, _act81, count _n81, _uc81, (round ((diag_tickTime - _t81) * 10)) / 10];
            [_cn81, ((count _oc81) > 0) && {(_uc81 != "")} && {(_uc81 != _usrc)}, format ["%1 uuid=%2 op=%3 waited=%4s", _act81, _uc81, (count _oc81) > 0, (round ((diag_tickTime - _t81) * 10)) / 10]] call EEM_fnc_atCheck;
        };
    } forEach [["AT81c.pasteAtCursorEmits", "PasteUnit"], ["AT81d.pasteItemsEmits", "PasteItems"]];

    // AT82 - Eden's own Ctrl+Z / Ctrl+Y: the reverted state is a local edit, captured and sent.
    uiSleep 1;
    // Waits for the op, not a fixed time: the capture runs from the frame pump once the history is
    // quiet and nothing blocks it (fn_captureTick), and the run of 2026-12-16 16:51 saw it run 5.5 s
    // after the undo (no capture at all in between), where a fixed 1.5 s wait failed both cases.
    // The deadline needs BOTH 240 frames and 8 s: a stalled pump (no frames) is not given a pass,
    // and a fast one is not cut short. On a timeout the detail says what was holding the capture.
    private _wait82 = {
        params ["_want"];
        private _f0 = diag_frameNo;
        private _t0 = diag_tickTime;
        private _o = createHashMap;
        waitUntil {
            uiSleep 0.05;
            _o = ["entity.attribute", "a.skill", _usrc] call _opFor;
            private _v = [_o] call _valOf;
            (((count _o) > 0) && {_v isEqualType 0} && {(abs (_v - _want)) < 0.01}) || {((diag_frameNo - _f0) >= 240) && {(diag_tickTime - _t0) >= 8}}
        };
        diag_log text format ["[EEM-AT] AT82 measure: op for skill %1 %2 after %3 s / %4 frames (captureTimer=%5 applyBusy=%6 suspendFor=%7)", _want, ["not seen", "seen"] select ((count _o) > 0), (round ((diag_tickTime - _t0) * 10)) / 10, diag_frameNo - _f0, missionNamespace getVariable ["EEM_captureTimer", -1], call EEM_fnc_applyBusy, ((missionNamespace getVariable ["EEM_captureSuspendUntil", 0]) - diag_tickTime) max 0];
        _o
    };
    call _arm;
    _src set3DENAttribute ["skill", 0.2];
    // The edit itself must be captured first, or the undo reverts to a baseline that never moved.
    [0.2] call _wait82;
    call _arm;
    do3DENAction "Undo";
    uiSleep 0.2;
    private _sk82 = [_src, "skill", -1] call EEM_fnc_attrOr;
    private _op82 = createHashMap;
    if ((_sk82 isEqualType 0) && {((abs (_sk82 - 0.2)) > 0.01)}) then { _op82 = [_sk82] call _wait82; };
    private _v82 = [_op82] call _valOf;
    if ((_sk82 isEqualType 0) && {((abs (_sk82 - 0.2)) < 0.01)}) then {
        ["AT82a.edenUndoEmits", false, "do3DENAction Undo left the skill at 0.2", "Eden Undo did nothing in this session (no display focus?), nothing to capture"] call EEM_fnc_atCheck;
        ["AT82b.edenRedoEmits", false, "undo had no effect", "Eden Undo did nothing"] call EEM_fnc_atCheck;
    } else {
        ["AT82a.edenUndoEmits", ((count _op82) > 0) && {(_v82 isEqualType 0)} && {((abs (_v82 - _sk82)) < 0.01)} && {((abs (_v82 - 0.2)) > 0.01)}, format ["engine skill=%1 op=%2 value=%3", _sk82, (count _op82) > 0, _v82]] call EEM_fnc_atCheck;
        call _arm;
        do3DENAction "Redo";
        private _op82b = [0.2] call _wait82;
        private _v82b = [_op82b] call _valOf;
        ["AT82b.edenRedoEmits", ((count _op82b) > 0) && {(_v82b isEqualType 0)} && {((abs (_v82b - 0.2)) < 0.01)}, format ["op=%1 value=%2", (count _op82b) > 0, _v82b]] call EEM_fnc_atCheck;
    };

    // AT83 - the dock Undo / Redo buttons (menuUndo / menuRedo) on a generic attribute.
    uiSleep 1;
    call _arm;
    // The value before the edit, read here: it depends on how AT82 ended.
    private _was83 = [_src, "skill", -1] call EEM_fnc_attrOr;
    _src set3DENAttribute ["skill", 0.6];
    uiSleep 1.5;
    private _st83 = [_src, "skill", -1] call EEM_fnc_attrOr;
    private _uOk83 = false;
    isNil { _uOk83 = [] call EEM_fnc_menuUndo; };
    private _inv83 = ["undo.inverse", "", _usrc] call _opFor;
    private _iv83 = ((_inv83 getOrDefault ["payload", createHashMap]) getOrDefault ["inverse", createHashMap]);
    private _ip83 = _iv83 getOrDefault ["payload", createHashMap];
    ["AT83a.dockUndoInverts", (_uOk83 isEqualTo true) && {((_ip83 getOrDefault ["key", ""]) isEqualTo "a.skill")} && {(["undo.inverse"] call _ringHas)}, format ["menuUndo=%1 inverse key=%2 value=%3 (before: %4)", _uOk83, _ip83 getOrDefault ["key", "?"], _ip83 getOrDefault ["value", "?"], _st83]] call EEM_fnc_atCheck;
    if ((count _inv83) > 0) then {
        [_inv83, _usrc] call _peer;
        private _after83 = [_src, "skill", -1] call EEM_fnc_attrOr;
        ["AT83b.dockUndoRestores", (_after83 isEqualType 0) && {(_was83 isEqualType 0)} && {((abs (_after83 - _was83)) < 0.01)} && {((abs (_was83 - 0.6)) > 0.01)}, format ["skill after the inverse=%1 (expected the value before the edit, %2)", _after83, _was83]] call EEM_fnc_atCheck;
        uiSleep 1;
        missionNamespace setVariable ["EEM_sentRing", []];
        private _rOk83 = false;
        isNil { _rOk83 = [] call EEM_fnc_menuRedo; };
        ["AT83c.dockRedoResends", (_rOk83 isEqualTo true) && {(["entity.attribute"] call _ringHas)}, format ["menuRedo=%1", _rOk83]] call EEM_fnc_atCheck;
    } else {
        ["AT83b.dockUndoRestores", false, "no undo.inverse was sent"] call EEM_fnc_atCheck;
        ["AT83c.dockRedoResends", false, "no undo.inverse was sent"] call EEM_fnc_atCheck;
    };

    // AT84 - a string with quotes and a trailing backslash survives JSON write + read, and the
    // frame has no backslash-quote pair, which the extension's unwrap would corrupt.
    private _s84 = toString [113, 34, 120, 34, 92, 110, 92, 3, 92];
    private _j84 = [_s84] call EEM_fnc_valToJson;
    private _bad84 = toString [92, 34];
    private _arr84 = ["[" + _j84 + "]"] call EEM_fnc_jsonParse;
    private _back84 = "";
    if (_arr84 isEqualType []) then { if ((count _arr84) == 1) then { _back84 = _arr84 select 0; }; };
    private _inner84 = _j84 select [1, (count _j84) - 2];
    private _noPair84 = !(_bad84 in _inner84);
    ["AT84.jsonQuoteRoundTrip", (_back84 isEqualTo _s84) && _noPair84, format ["roundTrip=%1 noBackslashQuotePair=%2 length=%3", _back84 isEqualTo _s84, _noPair84, count _j84]] call EEM_fnc_atCheck;

    // AT85 - Arsenal path: loadout + save3DENInventory (as its OK button does), then the
    // arsenalClosed event; the hook must fire and an op must follow.
    private _hooks85 = missionNamespace getVariable ["EEM_hooks", []];
    call _arm;
    private _n85 = missionNamespace getVariable ["EEM_hookFired", 0];
    private _ld85 = getUnitLoadout _src;
    if ((count _ld85) > 6) then { _ld85 set [6, "H_HelmetSpecB"]; };
    _src setUnitLoadout _ld85;
    save3DENInventory [_src];
    [missionNamespace, "arsenalClosed", [displayNull, false]] call BIS_fnc_callScriptedEventHandler;
    uiSleep 1.5;
    private _op85 = ["entity.attribute", "a.unitLoadout", _usrc] call _opFor;
    private _v85 = [_op85] call _valOf;
    ["AT85a.arsenalHookFires", ("arsenalClosed" in _hooks85) && {((missionNamespace getVariable ["EEM_hookFired", 0]) > _n85)}, format ["hooks=%1 fired=%2", _hooks85, (missionNamespace getVariable ["EEM_hookFired", 0]) - _n85]] call EEM_fnc_atCheck;
    ["AT85b.arsenalEmitsLoadout", ((count _op85) > 0) && {(_v85 isEqualType [])} && {((count _v85) > 6)} && {((_v85 select 6) isEqualTo "H_HelmetSpecB")}, format ["op=%1", (count _op85) > 0]] call EEM_fnc_atCheck;
    // A full-size loadout (ACE-like: 150 stacks) is valid and fits the op limit.
    private _big85 = +_ld85;
    private _items85 = [];
    for "_i" from 1 to 150 do { _items85 pushBack [format ["ACE_item_%1", _i], 3]; };
    _big85 set [3, ["U_B_CombatUniform_mcam", _items85]];
    private _bj85 = [_big85] call EEM_fnc_valToJson;
    ["AT85c.bigLoadoutFits", ([_big85] call EEM_fnc_genValid) && {((count _bj85) < 90000)}, format ["jsonChars=%1", count _bj85]] call EEM_fnc_atCheck;

    // AT86 - ACE Arsenal event. EEM subscribes through CBA alone (fn_hookEvents), so raising the
    // CBA event tests the hook without ACE. SKIP only without CBA; looked up like fn_hookEvents.
    private _le86 = missionNamespace getVariable ["CBA_fnc_localEvent", uiNamespace getVariable ["CBA_fnc_localEvent", {}]];
    if ((isNil "_le86") || {!(_le86 isEqualType {})} || {(_le86 isEqualTo {})}) then {
        ["AT86.aceArsenalEvent", false, "CBA_fnc_localEvent is not defined", "CBA not loaded"] call EEM_fnc_atCheck;
    } else {
        private _n86 = missionNamespace getVariable ["EEM_hookFired", 0];
        ["ace_arsenal_displayClosed", []] call _le86;
        uiSleep 0.3;
        ["AT86.aceArsenalEvent", ("ace_arsenal_displayClosed" in (missionNamespace getVariable ["EEM_hooks", []])) && {((missionNamespace getVariable ["EEM_hookFired", 0]) > _n86)}, format ["hooks=%1 fired=%2 aceLoaded=%3 hookedInCurrentCbaNamespace=%4", missionNamespace getVariable ["EEM_hooks", []], (missionNamespace getVariable ["EEM_hookFired", 0]) - _n86, isClass (configFile >> "CfgPatches" >> "ace_arsenal"), (missionNamespace getVariable ["cba_events_eventNamespace", locationNull]) isEqualTo (missionNamespace getVariable ["EEM_cbaHookNs", objNull])]] call EEM_fnc_atCheck;
    };

    // AT87 - identity: a face change is captured.
    call _arm;
    private _face87 = [_src, "face", ""] call EEM_fnc_attrOr;
    private _faces87 = (configProperties [configFile >> "CfgFaces" >> "Man_A3", "isClass _x && {getNumber (_x >> 'disabled') == 0}", true]) apply { configName _x };
    private _newFace87 = "";
    { if ((_newFace87 == "") && {(_x != _face87)}) then { _newFace87 = _x; }; } forEach _faces87;
    if ((_newFace87 == "") || {!(_face87 isEqualType "")}) then {
        ["AT87.identityEmits", false, format ["face reads %1", _face87], "no readable face attribute here"] call EEM_fnc_atCheck;
    } else {
        _src set3DENAttribute ["face", _newFace87];
        uiSleep 1.5;
        private _op87 = ["entity.attribute", "a.face", _usrc] call _opFor;
        ["AT87.identityEmits", ((count _op87) > 0) && {(([_op87] call _valOf) isEqualTo _newFace87)}, format ["op=%1 face=%2", (count _op87) > 0, _newFace87]] call EEM_fnc_atCheck;
    };

    // AT88 - garage event + group membership through the link, applied on a peer.
    private _n88 = missionNamespace getVariable ["EEM_hookFired", 0];
    [missionNamespace, "garageClosed", [displayNull, false]] call BIS_fnc_callScriptedEventHandler;
    ["AT88a.garageHookFires", ("garageClosed" in (missionNamespace getVariable ["EEM_hooks", []])) && {((missionNamespace getVariable ["EEM_hookFired", 0]) > _n88)}, "garageClosed handler"] call EEM_fnc_atCheck;
    private _g1 = group _src;
    private _g2 = group _twin;
    if ((isNull _g1) || {isNull _g2} || {(_g1 isEqualTo _g2)}) then {
        ["AT88b.groupMembershipEmits", false, "units share or lack a group", "no distinct Eden groups"] call EEM_fnc_atCheck;
    } else {
        private _ug1 = [get3DENEntityID _g1] call EEM_fnc_uuidOfEden;
        call _arm;
        add3DENConnection ["Group", [_twin], _g1];
        uiSleep 1.5;
        private _op88 = ["connection.add", "", ""] call _opFor;
        private _pl88 = _op88 getOrDefault ["payload", createHashMap];
        ["AT88b.groupMembershipEmits", ((count _op88) > 0) && {((_pl88 getOrDefault ["connection", ""]) isEqualTo "Group")} && {((_pl88 getOrDefault ["to", ""]) isEqualTo _ug1)}, format ["op=%1 to=%2 want=%3", (count _op88) > 0, _pl88 getOrDefault ["to", "?"], _ug1]] call EEM_fnc_atCheck;
    };

    // Cleanup, then restore the session flags saved at the start.
    private _del = _made select { [_x] call EEM_fnc_entAlive };
    // Their groups too: runs of 12-02 (group 75) and 12-08 13:42 (group 83, the source unit's
    // group, target of AT88's Group link) kept the group after its units were deleted, and
    // delete3DENEntities on that empty group did nothing (logged twice, no effect). So the groups
    // go first, with their units, as a user deleting the group in the entity list does; the units
    // left are deleted after; an Eden group still there is removed with deleteGroup.
    private _grps = [];
    { if (_x isEqualType objNull) then { private _g = group _x; if ((!isNull _g) && {!(_g in _grps)}) then { _grps pushBack _g; }; }; } forEach _del;
    if ((count _grps) > 0) then { isNil { delete3DENEntities _grps; }; };
    uiSleep 0.3;
    _del = _del select { [_x] call EEM_fnc_entAlive };
    if ((count _del) > 0) then { isNil { delete3DENEntities _del; }; };
    uiSleep 0.3;
    private _gLeft = _grps select { (!isNull _x) && {(get3DENEntityID _x) isEqualType 0} && {(get3DENEntityID _x) >= 0} };
    if ((count _gLeft) > 0) then {
        diag_log text format ["[EEM-AT] atAction cleanup: %1 group(s) left after the group delete (ids %2, units %3), deleteGroup", count _gLeft, _gLeft apply { get3DENEntityID _x }, _gLeft apply { count (units _x) }];
        { if ((count (units _x)) == 0) then { deleteGroup _x; }; } forEach _gLeft;
    };
    uiSleep 0.3;
    _gLeft = _grps select { (!isNull _x) && {(get3DENEntityID _x) isEqualType 0} && {(get3DENEntityID _x) >= 0} };
    if ((count _gLeft) > 0) then { diag_log text format ["[EEM-AT] atAction cleanup: group(s) %1 still in the scene, AT999 will name them", _gLeft apply { get3DENEntityID _x }]; };
    isNil {
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _saved;
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        call EEM_fnc_connRebase;
    };
    diag_log text format ["[EEM-AT] atAction restored %1 session variables (sessionId now '%2')", count _saved, missionNamespace getVariable ["EEM_sessionId", ""]];
    missionNamespace setVariable ["EEM_atActionDone", true];
    true
