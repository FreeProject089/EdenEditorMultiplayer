    // I edited something another user holds a lock on: say so, clearly.
    //
    //   [_m] call EEM_fnc_lockWarn      from lock.warning and op.rejected
    //
    // lock.warning (advisory lock): the edit WENT THROUGH, it may override theirs.
    // op.rejected  (session strictLocks): the edit was REFUSED by the server.
    // One toast per entity per 3 s (a drag is many ops).
    params [["_m", createHashMap, [createHashMap]]];
    private _uuid = _m getOrDefault ["entityId", ""];
    // The server refuses SQF (init, conditions, scripts) while the host has code sync off. That is not
    // a lock: say so, once in a while, and do not "heal" the entity back (the text stays local).
    if ((_m getOrDefault ["code", ""]) isEqualTo "code-disabled") exitWith {
        private _nowC = diag_tickTime;
        if ((_nowC - (missionNamespace getVariable ["EEM_codeWarnAt", -100])) > 10) then {
            missionNamespace setVariable ["EEM_codeWarnAt", _nowC];
            diag_log text format ["[EEM] op refused by the server: code-disabled uuid=%1 (code sync is off for this session)", _uuid];
            if (is3DEN) then { [(["msg.codeSyncOff"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay; };
        };
        false
    };
    private _who = _m getOrDefault ["holderName", _m getOrDefault ["holder", "?"]];
    private _rejected = ((_m getOrDefault ["kind", ""]) == "op.rejected");
    private _now = diag_tickTime;
    private _seen = missionNamespace getVariable ["EEM_warnAt", createHashMap];
    private _what = "";
    private _txt = "";
    private _dc = [];
    if (!(_uuid isEqualType "")) then { _uuid = ""; };
    if (!(_who isEqualType "")) then { _who = "?"; };
    if ((count _who) > 32) then { _who = _who select [0, 32]; };
    if (_uuid == "") exitWith {
        diag_log "[EEM] lockWarn: no entityId, nothing to say";
        false
    };
    if ((_now - (_seen getOrDefault [_uuid, -100])) < 3) exitWith { false };
    _seen set [_uuid, _now];
    if ((count _seen) > 200) then { _seen = createHashMap; };
    missionNamespace setVariable ["EEM_warnAt", _seen];
    _what = [_uuid] call EEM_fnc_shortId;
    _dc = [_uuid] call EEM_fnc_dumpOfUuid;
    if ((count _dc) >= 2) then {
        if (((_dc select 0) isEqualType []) && {(count (_dc select 0)) >= 3}) then {
            if (((_dc select 0) select 2) isEqualType "") then { _what = (_dc select 0) select 2; };
        };
    };
    if (_rejected) then {
        _txt = ["msg.rejectedLocked", _what, _who] call EEM_fnc_tr;
    } else {
        _txt = ["msg.lockedBy", _who, _what] call EEM_fnc_tr;
    };
    diag_log text format ["[EEM] lockWarn: %1 uuid=%2 holder=%3", (_m getOrDefault ["kind", "?"]), _uuid, _who];
    if (is3DEN) then {
        [_txt, 1] call EEM_fnc_menuSay;
    };
    // A rejected edit was applied locally before the server answered: put the
    // entity back to the server's truth (rate-limited like any heal).
    if (_rejected) then { [] call EEM_fnc_healStart; };
    true
