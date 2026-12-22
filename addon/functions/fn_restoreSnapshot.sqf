    // Rebuild the Eden mission from a server snapshot: delete what the server holds, then recreate.
    //   [{state, revision[, branch, seq]}] call EEM_fnc_restoreSnapshot      (no useful return value)
    params ["_snap"];
    // No local mission.sqm while the deletes and the new content are still arriving (fn_localCopyRun).
    uiNamespace setVariable ["EEM_lcGraceUntil", diag_tickTime + 30];
    if (!(_snap isEqualType createHashMap)) exitWith {
        ["error", "restore", "refused", ["why", "argument is not a snapshot wrapper map"]] call EEM_fnc_log;
    };
    private _state = _snap getOrDefault ["state", nil];
    private _rev = _snap getOrDefault ["revision", 0];
    if (isNil "_state") exitWith { systemChat ("[EEM] " + (["msg.restoreNoState"] call EEM_fnc_tr)); };
    diag_log text format ["[EEM] restore rev=%1", _rev];
    private _rsT0 = diag_tickTime;
    systemChat (["msg.restoring", _rev] call EEM_fnc_tr);
    private _depth0 = missionNamespace getVariable ["EEM_applyDepth", 0];
    if (_depth0 <= 0) then { missionNamespace setVariable ["EEM_applyDepthSince", diag_tickTime]; };
    missionNamespace setVariable ["EEM_applyDepth", _depth0 + 1];
    // Everything here is about to be replaced: a copy is kept first (fn_safetyCopy).
    ["restore"] call EEM_fnc_safetyCopy;
    // Kept instead of deleted: what the server never received. In a session (uuids registered),
    // an object, trigger, logic or marker with no uuid was never sent, so no state can bring it
    // back; it stays, and the capture sends it after the rebuild. Categories past index 7 are
    // kinds EEM does not model and stay too. A first join (nothing registered yet) replaces the
    // local mission as before, after the safety copy above.
    private _inSession = ((count (missionNamespace getVariable ["EEM_edenToUuid", createHashMap])) > 0);
    private _keep = [];
    private _keepMk = [];
    private _keepOther = 0;
    // Delete everything else, groups last, as one undo step.
    collect3DENHistory {
        private _all = all3DENEntities;
        for "_pass" from 0 to 1 do {
            private _del = [];
            private _wantGroups = (_pass == 1);
            for "_ci" from 0 to ((count _all) - 1) do {
                // Index 1 is groups, 0 is objects (AGENTS.md §4.20).
                private _isGroup = (([_ci] call EEM_fnc_kindAt) == "Group");
                if ((_ci > 7) && {!_wantGroups}) then {
                    if ((_all select _ci) isEqualType []) then { _keepOther = _keepOther + (count (_all select _ci)); };
                };
                if ((_ci <= 7) && {(_wantGroups && {_isGroup}) || {(!_wantGroups) && {!_isGroup}}}) then {
                    {
                        if ((_x isEqualType objNull) && {!isNull _x}) then {
                            if (_inSession && {([get3DENEntityID _x] call EEM_fnc_uuidOfEden) isEqualTo ""}) then { _keep pushBack _x; } else { _del pushBack _x; };
                        };
                        if ((_x isEqualType grpNull) && {!isNull _x}) then {
                            // A group that holds a kept unit stays with it.
                            if (((units _x) findIf { _x in _keep }) < 0) then { _del pushBack _x; };
                        };
                        // Waypoints are arrays and markers are strings.
                        if ((_x isEqualType []) && {((count _x) == 2)}) then { _del pushBack _x; };
                        if ((_x isEqualType "") && {(_x != "")}) then {
                            private _mra = [_x] call EEM_fnc_resolveAny;
                            private _mu = "";
                            if ((_mra select 0) != "") then { _mu = [get3DENEntityID (_mra select 1)] call EEM_fnc_uuidOfEden; };
                            if (_inSession && {(_mra select 0) == "Marker"} && {_mu isEqualTo ""}) then { _keepMk pushBack _x; } else { _del pushBack _x; };
                        };
                    } forEach (_all select _ci);
                };
            };
            if ((count _del) > 0) then { delete3DENEntities _del; };
        };
        // Comments (index 7) and layers (index 6) are scalar ids: removed too, or the state's own
        // would be created a second time beside them (fn_lcApply adopts nothing after the reset).
        private _lcDel = 0;
        if ((count _all) > 7) then {
            if ((_all select 7) isEqualType []) then {
                { if ((_x isEqualType 0) && {_x >= 0}) then { delete3DENEntities [_x]; _lcDel = _lcDel + 1; }; } forEach (_all select 7);
            };
        };
        if ((count _all) > 6) then {
            if ((_all select 6) isEqualType []) then {
                // The removal only takes effect later in the frame: until then the layer still
                // answers by name, and layerApply / lcApply put the rebuilt objects into it,
                // and they vanish with it (two-PC run: 56 restored objects deleted 4 s after each
                // branch switch, then 58 merge conflicts). Removed ids are tombstoned for 3 s.
                private _gone = uiNamespace getVariable ["EEM_layersGone", createHashMap];
                { if ((_x isEqualType 0) && {_x >= 0}) then { remove3DENLayer _x; _gone set [_x, diag_tickTime]; _lcDel = _lcDel + 1; }; } forEach (_all select 6);
                uiNamespace setVariable ["EEM_layersGone", _gone];
            };
        };
        diag_log text format ["[EEM] restore: %1 layer(s) / comment(s) removed before the rebuild", _lcDel];
    };
    // Reset before recreating: applyCreate registers uuids as it goes, and pre-restore
    // ops no longer describe this mission. "restore" keeps the inbox, which already holds
    // the ops that follow the snapshot.
    ["restore"] call EEM_fnc_resetSessionState;
    missionNamespace setVariable ["EEM_lastApplied", _rev];
    // Recreate entities and mission attributes as one undo step.
    collect3DENHistory {
        private _ents = (_state getOrDefault ["entities", createHashMap]);
        if (!(_ents isEqualType createHashMap)) then { _ents = createHashMap; };
        private _wpl = [];
        {
            private _uuid = _x;
            private _rec = _y;
            // Layers and editor comments (class "") have their own apply (fn_lcApply).
            private _lcK = "";
            if (_rec isEqualType createHashMap) then { _lcK = _rec getOrDefault ["kind", ""]; };
            if ((_lcK in ["Layer", "Comment"]) && {!((_rec getOrDefault ["deleted", false]) isEqualTo true)}) then {
                ["entity.create", _uuid, createHashMapFromArray [["kind", _lcK], ["class", ""], ["position", _rec getOrDefault ["position", [0, 0, 0]]], ["attrs", _rec getOrDefault ["attrs", createHashMap]]]] call EEM_fnc_lcApply;
            };
            if ((_rec isEqualType createHashMap) && {!(_lcK in ["Layer", "Comment"])} && {!((_rec getOrDefault ["deleted", false]))}) then {
                private _cls = _rec getOrDefault ["class", ""];
                if ((_cls isEqualType "") && {_cls != ""}) then {
                    private _cp = createHashMapFromArray [
                        ["kind", _rec getOrDefault ["kind", "Object"]],
                        ["class", _cls],
                        ["mod", _rec getOrDefault ["mod", ""]],
                        ["position", _rec getOrDefault ["position", [0, 0, 0]]],
                        ["rotation", _rec getOrDefault ["rotation", [0, 0, 0]]],
                        ["attrs", _rec getOrDefault ["attrs", createHashMap]]
                    ];
                    // A waypoint needs its group's uuid, and waypoints are created after everything
                    // else in route order (wpIndex), so the route matches the server's.
                    if ((_rec getOrDefault ["kind", "Object"]) isEqualTo "Waypoint") then {
                        private _rg = _rec getOrDefault ["group", ""];
                        if ((_rg isEqualType "") && {(_rg != "")}) then { _cp set ["group", _rg]; };
                        private _rw = _rec getOrDefault ["wpIndex", 9999];
                        if (!(_rw isEqualType 0)) then { _rw = 9999; };
                        _cp set ["wpIndex", _rw];
                        _wpl pushBack [_rw, (count _wpl), _uuid, _cp];
                    } else {
                        [_uuid, _cp] call EEM_fnc_applyCreate;
                    };
                } else {
                    diag_log text format ["[EEM] restore: skip %1 (bad class)", _uuid];
                };
            };
        } forEach _ents;
        // Links, before the waypoints: a unit's Group link is what gives its auto group the group's
        // identity (fn_groupAdopt), and a waypoint needs that group. This rebuild used to leave every
        // link out: groups, syncs and trigger owners only came back through the repair that followed.
        private _links = _state getOrDefault ["connections", []];
        if (!(_links isEqualType [])) then { _links = []; };
        // The state keeps the links of deleted entities: those are nobody's.
        private _lv = { private _r = _ents getOrDefault [_this, createHashMap]; (_r isEqualType createHashMap) && {(count _r) > 0} && {!((_r getOrDefault ["deleted", false]) isEqualTo true)} };
        _links = _links select { (_x isEqualType createHashMap) && {!((_x getOrDefault ["connection", ""]) isEqualTo "")} && {(_x getOrDefault ["from", ""]) call _lv} && {(_x getOrDefault ["to", ""]) call _lv} };
        private _wpU = _wpl apply { _x select 2 };
        private _late = [];
        {
            if (((_x get "from") in _wpU) || {(_x get "to") in _wpU} || {!((_x get "connection") isEqualTo "Group")}) then { _late pushBack _x; } else { [_x] call EEM_fnc_applyConnAdd; };
        } forEach _links;
        _wpl sort true;
        {
            [(_x select 2), (_x select 3)] call EEM_fnc_applyCreate;
        } forEach _wpl;
        { [_x] call EEM_fnc_applyConnAdd; } forEach _late;
        private _miss = (_state getOrDefault ["mission", createHashMap]);
        if (!(_miss isEqualType createHashMap)) then { _miss = createHashMap; };
        {
            private _dot = _x find ".";
            if (_dot > 0) then {
                // Remote input: same allowlist as fn_applyMissionAttr.
                // Section string on the left, [key, value] on the right (AGENTS.md §4.6).
                // Unverified in-engine: unsaved sessions do not persist these (AGENTS.md §4.9).
                private _rkey = _x select [_dot + 1];
                private _rsec = _x select [0, _dot];
                if (_rsec == "EEMCompat") then {
                    ["recv", _rkey, _y] call EEM_fnc_compatBridge;
                } else {
                    if (([_rkey, _y, _rsec] call EEM_fnc_attrAllowed) && {(["Mission", _x, _y] call EEM_fnc_compatRule) == ""}) then {
                        _rsec set3DENMissionAttribute [_rkey, _y];
                        if (_rsec == "Intel") then { [_rkey, _y] call EEM_fnc_envPreview; };
                        ["Mission", _x, objNull, _y] call EEM_fnc_compatRefresh;
                    };
                };
            };
        } forEach _miss;
    };
    private _newBase = call EEM_fnc_snapshotLocal;
    // What was kept is left out of the baseline, so the next capture sends it as new.
    private _keptN = 0;
    {
        private _kid = get3DENEntityID _x;
        _newBase deleteAt (str _kid);
        if (!isNull (group _x)) then { _newBase deleteAt (str (get3DENEntityID (group _x))); };
        _keptN = _keptN + 1;
    } forEach (_keep select { !isNull _x });
    {
        private _kra = [_x] call EEM_fnc_resolveAny;
        if ((_kra select 0) != "") then { _newBase deleteAt (str (get3DENEntityID (_kra select 1))); _keptN = _keptN + 1; };
    } forEach _keepMk;
    missionNamespace setVariable ["EEM_baseline", _newBase];
    if ((_keptN + _keepOther) > 0) then {
        diag_log text format ["[EEM] restore: KEPT %1 entities the server never received (sent now as new) and %2 of kinds EEM does not model, not deleted", _keptN, _keepOther];
        systemChat (["msg.restoreKeptLocal", _keptN + _keepOther] call EEM_fnc_tr);
        missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
    };
    // Layers and comments left from before the restore become the baseline (not re-sent).
    ["rebase"] call EEM_fnc_lcCapture;
    call EEM_fnc_connRebase;
    missionNamespace setVariable ["EEM_rebaselinePending", false];
    missionNamespace setVariable ["EEM_applyDepth", (missionNamespace getVariable ["EEM_applyDepth", 0]) - 1];
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.5];
    // A branch switch rides on this wrapper: the client is on the new branch only once
    // the state has been rebuilt.
    private _bn = _snap getOrDefault ["branch", nil];
    if (!isNil "_bn") then {
        missionNamespace setVariable ["EEM_branch", _bn];
        missionNamespace setVariable ["EEM_lastSeq", _snap getOrDefault ["seq", 0]];
        diag_log text format ["[EEM] restore: now on branch %1", _bn];
    };
    systemChat (["msg.restored", _rev] call EEM_fnc_tr);
    diag_log text format ["[EEM] restored rev=%1", _rev];
    ["restore", diag_tickTime - _rsT0, 0] call EEM_fnc_perfNote;
    // Verified once the ops behind the snapshot are in and the ground is settled (fn_syncWatch): a
    // digest taken now is compared with a later revision and always "differs".
    missionNamespace setVariable ["EEM_syncVerifyAt", -1000];
