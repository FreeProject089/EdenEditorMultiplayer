    params ["_snap"];
    // Wrapper shape: {state, revision[, branch, seq]}. Anything else (e.g. a
    // bare folded state) has no `state` key and is refused below, loudly.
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
    // Step 1: delete everything (non-groups first, groups last), one undo step.
    collect3DENHistory {
        private _all = all3DENEntities;
        for "_pass" from 0 to 1 do {
            private _del = [];
            private _wantGroups = (_pass == 1);
            for "_ci" from 0 to ((count _all) - 1) do {
                private _isGroup = (_ci == 0);
                if ((_wantGroups && {_isGroup}) || {(!_wantGroups) && {!_isGroup}}) then {
                    {
                        if ((_x isEqualType objNull) || {(_x isEqualType grpNull)}) then {
                            if (!isNull _x) then { _del pushBack _x; };
                        };
                        // Waypoints (arrays) and markers (strings) are entities too.
                        if ((_x isEqualType []) && {((count _x) == 2)}) then { _del pushBack _x; };
                        if ((_x isEqualType "") && {(_x != "")}) then { _del pushBack _x; };
                    } forEach (_all select _ci);
                };
            };
            if ((count _del) > 0) then { delete3DENEntities _del; };
        };
    };
    // Step 2: reset identity/watermark/stacks BEFORE recreating (applyCreate
    // registers UUIDs as it goes; pre-restore ops no longer describe this
    // mission, so undo stacks reset too).
    // One shared reset (identity, pending, seen, undo stacks, touched-set...);
    // "restore" keeps the inbox, which already holds the ops that follow the
    // snapshot.
    ["restore"] call EEM_fnc_resetSessionState;
    missionNamespace setVariable ["EEM_lastApplied", _rev];
    // Step 3: recreate live entities + mission attrs, one undo step.
    collect3DENHistory {
        private _ents = (_state getOrDefault ["entities", createHashMap]);
        if (!(_ents isEqualType createHashMap)) then { _ents = createHashMap; };
        private _wpl = [];
        {
            private _uuid = _x;
            private _rec = _y;
            if ((_rec isEqualType createHashMap) && {!((_rec getOrDefault ["deleted", false]))}) then {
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
                    // 0.4.6: a waypoint needs the uuid of its group (applyCreateWaypoint refuses it otherwise) and
                    // is created AFTER the rest, in route order (wpIndex), so the route comes out as the server has it.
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
                // Mission attributes are remote input as well: same allowlist
                // as fn_applyMissionAttr (section, EEM_* and code-bearing names).
                //
                // set3DENMissionAttribute takes a section STRING on the left and
                // [class, value] on the right (AGENTS 4.6). The previous code took
                // `_x select [_dot+1]`, which on a string is a substring, and then
                // gated the write on `isEqualType []`, so it looks like it never
                // wrote an attribute. NOT verified in-engine (the engine does not
                // persist mission attributes in an unsaved session, AGENTS 4.9).
                private _rkey = _x select [_dot + 1];
                private _rsec = _x select [0, _dot];
                if ([_rkey, _y, _rsec] call EEM_fnc_attrAllowed) then {
                    _rsec set3DENMissionAttribute [_rkey, _y];
                };
            };
        } forEach _miss;
    };
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    call EEM_fnc_connRebase;
    missionNamespace setVariable ["EEM_rebaselinePending", false];
    missionNamespace setVariable ["EEM_applyDepth", (missionNamespace getVariable ["EEM_applyDepth", 0]) - 1];
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.5];
    // A branch handover (branch.state) rides on this wrapper: the client only
    // counts as being on the new branch once the state has really been rebuilt.
    private _bn = _snap getOrDefault ["branch", nil];
    if (!isNil "_bn") then {
        missionNamespace setVariable ["EEM_branch", _bn];
        missionNamespace setVariable ["EEM_lastSeq", _snap getOrDefault ["seq", 0]];
        diag_log text format ["[EEM] restore: now on branch %1", _bn];
    };
    systemChat (["msg.restored", _rev] call EEM_fnc_tr);
    diag_log text format ["[EEM] restored rev=%1", _rev];
    [] call EEM_fnc_sendVerify;
