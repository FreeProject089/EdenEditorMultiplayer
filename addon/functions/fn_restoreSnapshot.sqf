    // Rebuild the Eden mission from a server snapshot: delete everything, then recreate.
    //   [{state, revision[, branch, seq]}] call EEM_fnc_restoreSnapshot
    params ["_snap"];
    // No local mission.sqm while the deletes and the new content are still arriving (fn_localCopyRun).
    uiNamespace setVariable ["EEM_lcGraceUntil", diag_tickTime + 30];
    if (!(_snap isEqualType createHashMap)) exitWith {
        diag_log "[EEM] restoreSnapshot: argument is not a snapshot wrapper map, refused";
    };
    private _state = _snap getOrDefault ["state", nil];
    private _rev = _snap getOrDefault ["revision", 0];
    if (isNil "_state") exitWith { systemChat ("[EEM] " + (["msg.restoreNoState"] call EEM_fnc_tr)); };
    diag_log text format ["[EEM] restore rev=%1", _rev];
    systemChat (["msg.restoring", _rev] call EEM_fnc_tr);
    private _depth0 = missionNamespace getVariable ["EEM_applyDepth", 0];
    if (_depth0 <= 0) then { missionNamespace setVariable ["EEM_applyDepthSince", diag_tickTime]; };
    missionNamespace setVariable ["EEM_applyDepth", _depth0 + 1];
    // Delete everything, groups last, as one undo step.
    collect3DENHistory {
        private _all = all3DENEntities;
        for "_pass" from 0 to 1 do {
            private _del = [];
            private _wantGroups = (_pass == 1);
            for "_ci" from 0 to ((count _all) - 1) do {
                // Index 1 is groups, 0 is objects (AGENTS.md §4.20).
                private _isGroup = (([_ci] call EEM_fnc_kindAt) == "Group");
                if ((_wantGroups && {_isGroup}) || {(!_wantGroups) && {!_isGroup}}) then {
                    {
                        if ((_x isEqualType objNull) || {(_x isEqualType grpNull)}) then {
                            if (!isNull _x) then { _del pushBack _x; };
                        };
                        // Waypoints are arrays and markers are strings.
                        if ((_x isEqualType []) && {((count _x) == 2)}) then { _del pushBack _x; };
                        if ((_x isEqualType "") && {(_x != "")}) then { _del pushBack _x; };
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
                { if ((_x isEqualType 0) && {_x >= 0}) then { remove3DENLayer _x; _lcDel = _lcDel + 1; }; } forEach (_all select 6);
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
        _wpl sort true;
        {
            [(_x select 2), (_x select 3)] call EEM_fnc_applyCreate;
        } forEach _wpl;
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
                if ([_rkey, _y, _rsec] call EEM_fnc_attrAllowed) then {
                    _rsec set3DENMissionAttribute [_rkey, _y];
                };
            };
        } forEach _miss;
    };
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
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
    [] call EEM_fnc_sendVerify;
