    params ["_snap"];
    private _state = _snap getOrDefault ["state", nil];
    private _rev = _snap getOrDefault ["revision", 0];
    if (isNil "_state") exitWith { systemChat ("[EEM] " + (["msg.restoreNoState"] call EEM_fnc_tr)); };
    diag_log text format ["[EEM] restore rev=%1", _rev];
    systemChat (["msg.restoring", _rev] call EEM_fnc_tr);
    missionNamespace setVariable ["EEM_applyDepth", (missionNamespace getVariable ["EEM_applyDepth", 0]) + 1];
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
                    } forEach (_all select _ci);
                };
            };
            if ((count _del) > 0) then { delete3DENEntities _del; };
        };
    };
    // Step 2: reset identity/watermark/stacks BEFORE recreating (applyCreate
    // registers UUIDs as it goes; pre-restore ops no longer describe this
    // mission, so undo stacks reset too).
    missionNamespace setVariable ["EEM_uuidToEden", createHashMap];
    missionNamespace setVariable ["EEM_edenToUuid", createHashMap];
    missionNamespace setVariable ["EEM_pendingOps", createHashMap];
    missionNamespace setVariable ["EEM_seenOpIds", []];
    missionNamespace setVariable ["EEM_myOps", []];
    missionNamespace setVariable ["EEM_myPreimages", createHashMap];
    missionNamespace setVariable ["EEM_redoStack", []];
    missionNamespace setVariable ["EEM_lastApplied", _rev];
    // Step 3: recreate live entities + mission attrs, one undo step.
    collect3DENHistory {
        private _ents = (_state getOrDefault ["entities", createHashMap]);
        if (!(_ents isEqualType createHashMap)) then { _ents = createHashMap; };
        {
            private _uuid = _x;
            private _rec = _y;
            if ((_rec isEqualType createHashMap) && {!((_rec getOrDefault ["deleted", false]))}) then {
                private _cls = _rec getOrDefault ["class", ""];
                if ((_cls isEqualType "") && {_cls != ""}) then {
                    private _cp = createHashMapFromArray [
                        ["kind", _rec getOrDefault ["kind", "Object"]],
                        ["class", _cls],
                        ["position", _rec getOrDefault ["position", [0, 0, 0]]],
                        ["rotation", _rec getOrDefault ["rotation", [0, 0, 0]]],
                        ["attrs", _rec getOrDefault ["attrs", createHashMap]]
                    ];
                    [_uuid, _cp] call EEM_fnc_applyCreate;
                } else {
                    diag_log text format ["[EEM] restore: skip %1 (bad class)", _uuid];
                };
            };
        } forEach _ents;
        private _miss = (_state getOrDefault ["mission", createHashMap]);
        if (!(_miss isEqualType createHashMap)) then { _miss = createHashMap; };
        {
            private _dot = _x find ".";
            if (_dot > 0) then {
                // ENGINE-VERIFIED 2026-09-27: set3DENMissionAttribute takes
                // [section, value] where section is a STRING. Passing
                // (_x select [_dot+1]) (an array) threw
                // "Type Array, String expected" and silently dropped every
                // mission attribute on restore.
                private _rest = _x select [_dot + 1];
                if (_rest isEqualType []) then {
                    if ((count _rest) > 0) then {
                        ((_x select [0, _dot])) set3DENMissionAttribute [_rest select 0, _y];
                    };
                };
            };
        } forEach _miss;
    };
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    missionNamespace setVariable ["EEM_applyDepth", (missionNamespace getVariable ["EEM_applyDepth", 0]) - 1];
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.5];
    systemChat (["msg.restored", _rev] call EEM_fnc_tr);
    diag_log text format ["[EEM] restored rev=%1", _rev];
    [] call EEM_fnc_sendVerify;
