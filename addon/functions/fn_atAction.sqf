    // Autotest cases AT77-AT84: the USER's path, not a direct function call.
    //
    // Why this exists. AT70-AT76 called genWrite / makeCreateOp directly and were green
    // while a real two-instance session could not copy-paste a vehicle, sync an Arsenal or
    // garage edit, or undo (AGENTS 4.11: a test that calls a function proves nothing about
    // the wiring). Here an edit is made the way Eden makes it (set3DENAttribute, or
    // do3DENAction "Copy" / "Paste" / "Undo" / "Redo"), then the test WAITS for the
    // engine event and the per-frame pump to do their work, and only then reads what was
    // captured:
    //   * EEM_myOps  - the ops the pump captured and sent (sendOp records every one);
    //   * EEM_sentRing - the frames handed to the extension;
    // and finally feeds a captured op to a SECOND entity through applyRemoteOp, which is
    // exactly the receive path of another client ("peer").
    //
    // A case whose PRECONDITION is missing (the engine did not keep the value, an Eden
    // action did nothing because the display has no focus) is a SKIP with the measured
    // reason. A precondition that holds and no op emitted is a FAIL: that is the defect.
    //
    // Scheduled: started by fn_autotest with spawn, sets EEM_atActionDone when finished.
    private _made = [];
    private _svJoined = missionNamespace getVariable ["EEM_joined", false];
    private _svSid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _svConn = missionNamespace getVariable ["EEM_connected", false];
    private _svWs = missionNamespace getVariable ["EEM_wsUp", true];
    private _svRing = missionNamespace getVariable ["EEM_sentRing", []];
    private _svRebase = missionNamespace getVariable ["EEM_rebaselinePending", false];
    private _svRev = missionNamespace getVariable ["EEM_lastApplied", 0];

    private _settle = {
        private _t0 = diag_tickTime;
        waitUntil {
            sleep 0.05;
            ((count (missionNamespace getVariable ["EEM_applyQueue", []])) == 0) || {(diag_tickTime - _t0) > 3}
        };
        sleep 0.3;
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
    private _valOf = {
        params ["_op"];
        (_op getOrDefault ["payload", createHashMap]) getOrDefault ["value", nil]
    };

    // The session the pump needs in order to capture: joined, with a session id. Nothing
    // is connected; the extension only queues what is sent.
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
    sleep 1;

    // AT77 - an attribute edit (what the Attributes dialog OK does) reaches the wire.
    call _arm;
    _src set3DENAttribute ["skill", 0.77];
    private _keep77 = [_src, "skill", -1] call EEM_fnc_attrOr;
    sleep 1.5;
    private _op77 = ["entity.attribute", "a.skill", _usrc] call _opFor;
    private _v77 = [_op77] call _valOf;
    private _em77 = ((count _op77) > 0) && {(_v77 isEqualType 0)} && {((abs (_v77 - 0.77)) < 0.01)};
    private _sent77 = ["a.skill"] call _ringHas;
    if (!(_keep77 isEqualType 0) || {((abs (_keep77 - 0.77)) > 0.01)}) then {
        ["AT77a.attributeEmits", false, format ["skill reads %1 after the write", _keep77], "the engine did not keep the skill value, nothing to capture"] call EEM_fnc_atCheck;
    } else {
        ["AT77a.attributeEmits", _em77 && {_sent77}, format ["op=%1 value=%2 onWire=%3 myOps=%4", (count _op77) > 0, _v77, _sent77, count (missionNamespace getVariable ["EEM_myOps", []])]] call EEM_fnc_atCheck;
    };
    if ((count _op77) > 0) then {
        [_op77, _utwin] call _peer;
        private _tw77 = [_twin, "skill", -1] call EEM_fnc_attrOr;
        ["AT77b.attributeAppliedOnPeer", (_tw77 isEqualType 0) && {((abs (_tw77 - 0.77)) < 0.01)}, format ["twin skill=%1", _tw77]] call EEM_fnc_atCheck;
    } else {
        ["AT77b.attributeAppliedOnPeer", false, "no op was captured, nothing to apply"] call EEM_fnc_atCheck;
    };

    // AT78 - equipment: the Arsenal writes unitLoadout; a helmet change is captured.
    call _arm;
    private _ld78 = getUnitLoadout _src;
    private _helmet = "H_HelmetB";
    if ((count _ld78) > 6) then { _ld78 set [6, _helmet]; };
    _src set3DENAttribute ["unitLoadout", _ld78];
    private _now78 = getUnitLoadout _src;
    private _kept78 = ((count _now78) > 6) && {((_now78 select 6) isEqualTo _helmet)};
    sleep 1.5;
    private _op78 = ["entity.attribute", "a.unitLoadout", _usrc] call _opFor;
    private _v78 = [_op78] call _valOf;
    private _em78 = ((count _op78) > 0) && {(_v78 isEqualType [])} && {((count _v78) > 6)} && {((_v78 select 6) isEqualTo _helmet)};
    if (!_kept78) then {
        ["AT78a.equipmentEmits", false, "unitLoadout write did not change the unit", "the engine did not apply the loadout, nothing to capture"] call EEM_fnc_atCheck;
    } else {
        private _h78 = "?";
        if (_v78 isEqualType []) then { if ((count _v78) > 6) then { _h78 = _v78 select 6; }; };
        ["AT78a.equipmentEmits", _em78, format ["op=%1 helmet=%2", (count _op78) > 0, _h78]] call EEM_fnc_atCheck;
    };
    if ((count _op78) > 0) then {
        [_op78, _utwin] call _peer;
        private _tl78 = getUnitLoadout _twin;
        private _ht78 = "?";
        if ((count _tl78) > 6) then { _ht78 = _tl78 select 6; };
        ["AT78b.equipmentAppliedOnPeer", ((count _tl78) > 6) && {((_tl78 select 6) isEqualTo _helmet)}, format ["twin helmet=%1", _ht78]] call EEM_fnc_atCheck;
    } else {
        ["AT78b.equipmentAppliedOnPeer", false, "no op was captured, nothing to apply"] call EEM_fnc_atCheck;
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
    sleep 1;
    call _arm;
    _veh set3DENAttribute ["ObjectTextureCustom0", _tex];
    private _tk79 = [_veh, "ObjectTextureCustom0", []] call EEM_fnc_attrOr;
    sleep 1.5;
    private _op79 = ["entity.attribute", "a.ObjectTextureCustom0", _uveh] call _opFor;
    private _v79 = [_op79] call _valOf;
    if (!(_tk79 isEqualTo _tex)) then {
        ["AT79a.appearanceEmits", false, format ["texture slot reads %1", _tk79], "this object has no ObjectTextureCustom0 attribute here, nothing to capture"] call EEM_fnc_atCheck;
    } else {
        ["AT79a.appearanceEmits", ((count _op79) > 0) && {(_v79 isEqualTo _tex)}, format ["op=%1 value=%2", (count _op79) > 0, _v79]] call EEM_fnc_atCheck;
    };
    if ((count _op79) > 0) then {
        [_op79, _uvtw] call _peer;
        private _t79 = [_vtw, "ObjectTextureCustom0", []] call EEM_fnc_attrOr;
        ["AT79b.appearanceAppliedOnPeer", (_t79 isEqualTo _tex), format ["twin texture=%1", _t79]] call EEM_fnc_atCheck;
    } else {
        ["AT79b.appearanceAppliedOnPeer", false, "no op was captured, nothing to apply"] call EEM_fnc_atCheck;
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
        sleep 1.5;
        private _op80 = ["entity.attribute", "x.groupID", _ug80] call _opFor;
        private _v80 = [_op80] call _valOf;
        if (!(_gid80 isEqualTo "AT77GRP")) then {
            ["AT80a.groupEditEmits", false, format ["groupId reads %1", _gid80], "the engine did not keep the callsign, nothing to capture"] call EEM_fnc_atCheck;
        } else {
            ["AT80a.groupEditEmits", ((count _op80) > 0) && {(_v80 isEqualTo "AT77GRP")}, format ["op=%1 value=%2", (count _op80) > 0, _v80]] call EEM_fnc_atCheck;
        };
        private _gt80 = group _twin;
        private _ugt80 = "";
        if (!isNull _gt80) then { _ugt80 = [get3DENEntityID _gt80] call EEM_fnc_uuidOfEden; };
        if (((count _op80) > 0) && {(_ugt80 != "")}) then {
            [_op80, _ugt80] call _peer;
            ["AT80b.groupEditAppliedOnPeer", ((groupId _gt80) isEqualTo "AT77GRP"), format ["twin group id=%1", groupId _gt80]] call EEM_fnc_atCheck;
        } else {
            ["AT80b.groupEditAppliedOnPeer", false, "no op or no twin group"] call EEM_fnc_atCheck;
        };
    };

    // AT81 - Ctrl+C / Ctrl+V through the Eden actions.
    _src set3DENAttribute ["name", "at77_copy"];
    sleep 1;
    call _arm;
    private _before81 = all3DENEntities select 0;
    set3DENSelected [_src];
    do3DENAction "Copy";
    do3DENAction "Paste";
    sleep 0.5;
    private _new81 = (all3DENEntities select 0) select { !(_x in _before81) };
    sleep 1.5;
    if ((count _new81) == 0) then {
        ["AT81a.pasteEmitsCreate", false, "Eden Copy / Paste created nothing", "do3DENAction Paste did nothing in this session (no display focus?), nothing to capture"] call EEM_fnc_atCheck;
        ["AT81b.pasteAppliedOnPeer", false, "nothing pasted", "nothing pasted"] call EEM_fnc_atCheck;
    } else {
        private _pn81 = _new81 select 0;
        _made append _new81;
        private _un81 = [get3DENEntityID _pn81] call EEM_fnc_uuidOfEden;
        private _op81 = ["entity.create", "", _un81] call _opFor;
        private _pl81 = _op81 getOrDefault ["payload", createHashMap];
        private _at81 = _pl81 getOrDefault ["attrs", createHashMap];
        private _gen81 = (keys _at81) select { (_x select [0, 2]) == "a." };
        ["AT81a.pasteEmitsCreate", ((count _op81) > 0) && {((_pl81 getOrDefault ["class", ""]) isEqualTo "B_Soldier_F")} && {((_at81 getOrDefault ["name", ""]) isEqualTo "at77_copy")} && {(["entity.create"] call _ringHas)}, format ["uuid=%1 op=%2 class=%3 name=%4 generic=%5", _un81, (count _op81) > 0, _pl81 getOrDefault ["class", "?"], _at81 getOrDefault ["name", "?"], count _gen81]] call EEM_fnc_atCheck;
        private _ufresh81 = call EEM_fnc_newUuid;
        if ((count _op81) > 0) then {
            private _c81 = +_op81;
            private _pp81 = +_pl81;
            _pp81 set ["position", [31] call EEM_fnc_atPos];
            _c81 set ["payload", _pp81];
            [_c81, _ufresh81] call _peer;
            private _pe81 = [_ufresh81] call EEM_fnc_edenOfUuid;
            if (!isNull _pe81) then { _made pushBack _pe81; };
            private _nm81 = "";
            if (!isNull _pe81) then { _nm81 = [_pe81, "name", ""] call EEM_fnc_attrOr; };
            ["AT81b.pasteAppliedOnPeer", (!isNull _pe81) && {(_nm81 isEqualTo "at77_copy")}, format ["created=%1 name=%2", !isNull _pe81, _nm81]] call EEM_fnc_atCheck;
        } else {
            ["AT81b.pasteAppliedOnPeer", false, "no create op was captured"] call EEM_fnc_atCheck;
        };
    };

    // AT82 - Eden's OWN Ctrl+Z / Ctrl+Y: the reverted state is a local edit, captured and sent.
    sleep 1;
    call _arm;
    _src set3DENAttribute ["skill", 0.2];
    sleep 1.5;
    call _arm;
    do3DENAction "Undo";
    sleep 1.5;
    private _sk82 = [_src, "skill", -1] call EEM_fnc_attrOr;
    private _op82 = ["entity.attribute", "a.skill", _usrc] call _opFor;
    private _v82 = [_op82] call _valOf;
    if ((_sk82 isEqualType 0) && {((abs (_sk82 - 0.2)) < 0.01)}) then {
        ["AT82a.edenUndoEmits", false, "do3DENAction Undo left the skill at 0.2", "Eden Undo did nothing in this session (no display focus?), nothing to capture"] call EEM_fnc_atCheck;
        ["AT82b.edenRedoEmits", false, "undo had no effect", "Eden Undo did nothing"] call EEM_fnc_atCheck;
    } else {
        ["AT82a.edenUndoEmits", ((count _op82) > 0) && {(_v82 isEqualType 0)} && {((abs (_v82 - _sk82)) < 0.01)} && {((abs (_v82 - 0.2)) > 0.01)}, format ["engine skill=%1 op=%2 value=%3", _sk82, (count _op82) > 0, _v82]] call EEM_fnc_atCheck;
        call _arm;
        do3DENAction "Redo";
        sleep 1.5;
        private _op82b = ["entity.attribute", "a.skill", _usrc] call _opFor;
        private _v82b = [_op82b] call _valOf;
        ["AT82b.edenRedoEmits", ((count _op82b) > 0) && {(_v82b isEqualType 0)} && {((abs (_v82b - 0.2)) < 0.01)}, format ["op=%1 value=%2", (count _op82b) > 0, _v82b]] call EEM_fnc_atCheck;
    };

    // AT83 - the dock Undo / Redo buttons (menuUndo / menuRedo) on a generic attribute.
    sleep 1;
    call _arm;
    _src set3DENAttribute ["skill", 0.6];
    sleep 1.5;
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
        ["AT83b.dockUndoRestores", (_after83 isEqualType 0) && {((abs (_after83 - 0.2)) < 0.01)}, format ["skill after the inverse=%1 (expected the value before the edit, 0.2)", _after83]] call EEM_fnc_atCheck;
        sleep 1;
        missionNamespace setVariable ["EEM_sentRing", []];
        private _rOk83 = false;
        isNil { _rOk83 = [] call EEM_fnc_menuRedo; };
        ["AT83c.dockRedoResends", (_rOk83 isEqualTo true) && {(["entity.attribute"] call _ringHas)}, format ["menuRedo=%1", _rOk83]] call EEM_fnc_atCheck;
    } else {
        ["AT83b.dockUndoRestores", false, "no undo.inverse was sent"] call EEM_fnc_atCheck;
        ["AT83c.dockRedoResends", false, "no undo.inverse was sent"] call EEM_fnc_atCheck;
    };

    // AT84 - transport: a string with quotes and a trailing backslash survives the JSON
    // writer and the reader, and the written frame has no backslash-quote pair (the
    // extension unwrap bug of 2026-10-20 lost the backslash of exactly that pair).
    private _s84 = toString [113, 34, 120, 34, 92, 110, 92, 3, 92];
    private _j84 = [_s84] call EEM_fnc_valToJson;
    private _bad84 = toString [92, 34];
    private _arr84 = ["[" + _j84 + "]"] call EEM_fnc_jsonParse;
    private _back84 = "";
    if (_arr84 isEqualType []) then { if ((count _arr84) == 1) then { _back84 = _arr84 select 0; }; };
    private _inner84 = _j84 select [1, (count _j84) - 2];
    private _noPair84 = !(_bad84 in _inner84);
    ["AT84.jsonQuoteRoundTrip", (_back84 isEqualTo _s84) && _noPair84, format ["roundTrip=%1 noBackslashQuotePair=%2 length=%3", _back84 isEqualTo _s84, _noPair84, count _j84]] call EEM_fnc_atCheck;

    // AT85 - Arsenal path: loadout set + save3DENInventory (what buttonOK does), then the
    // arsenalClosed scripted event; the hook must fire and the op must follow.
    private _hooks85 = missionNamespace getVariable ["EEM_hooks", []];
    call _arm;
    private _n85 = missionNamespace getVariable ["EEM_hookFired", 0];
    private _ld85 = getUnitLoadout _src;
    if ((count _ld85) > 6) then { _ld85 set [6, "H_HelmetSpecB"]; };
    _src setUnitLoadout _ld85;
    save3DENInventory [_src];
    [missionNamespace, "arsenalClosed", [displayNull, false]] call BIS_fnc_callScriptedEventHandler;
    sleep 1.5;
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

    // AT86 - ACE Arsenal event (SKIP without CBA / ACE).
    if (!(isClass (configFile >> "CfgPatches" >> "ace_arsenal")) || {isNil "CBA_fnc_localEvent"}) then {
        ["AT86.aceArsenalEvent", false, "ACE / CBA not loaded", "no ACE"] call EEM_fnc_atCheck;
    } else {
        private _n86 = missionNamespace getVariable ["EEM_hookFired", 0];
        ["ace_arsenal_displayClosed", []] call CBA_fnc_localEvent;
        sleep 0.3;
        ["AT86.aceArsenalEvent", ("ace_arsenal_displayClosed" in (missionNamespace getVariable ["EEM_hooks", []])) && {((missionNamespace getVariable ["EEM_hookFired", 0]) > _n86)}, format ["hooks=%1", missionNamespace getVariable ["EEM_hooks", []]]] call EEM_fnc_atCheck;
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
        sleep 1.5;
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
        sleep 1.5;
        private _op88 = ["connection.add", "", ""] call _opFor;
        private _pl88 = _op88 getOrDefault ["payload", createHashMap];
        ["AT88b.groupMembershipEmits", ((count _op88) > 0) && {((_pl88 getOrDefault ["connection", ""]) isEqualTo "Group")} && {((_pl88 getOrDefault ["to", ""]) isEqualTo _ug1)}, format ["op=%1 to=%2 want=%3", (count _op88) > 0, _pl88 getOrDefault ["to", "?"], _ug1]] call EEM_fnc_atCheck;
    };

    // Cleanup, then restore the session flags the other tests left.
    private _del = _made select { [_x] call EEM_fnc_entAlive };
    if ((count _del) > 0) then { isNil { delete3DENEntities _del; }; };
    sleep 0.5;
    missionNamespace setVariable ["EEM_joined", _svJoined];
    missionNamespace setVariable ["EEM_sessionId", _svSid];
    missionNamespace setVariable ["EEM_connected", _svConn];
    missionNamespace setVariable ["EEM_wsUp", _svWs];
    missionNamespace setVariable ["EEM_sentRing", _svRing];
    missionNamespace setVariable ["EEM_rebaselinePending", _svRebase];
    missionNamespace setVariable ["EEM_lastApplied", _svRev];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_redoStack", []];
    isNil { missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal]; call EEM_fnc_connRebase; };
    missionNamespace setVariable ["EEM_atActionDone", true];
    true
