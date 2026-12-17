    // Tell the user their change lost a conflict ("your change to X was overridden by Y").
    //   [msg] call EEM_fnc_onOverridden  ->  false when throttled or no entityId       from op.overridden
    // No state repair: the winning op arrives as an ordinary op.broadcast.
    // One toast per entity per 3 s.
    params [["_m", createHashMap, [createHashMap]]];
    private _uuid = _m getOrDefault ["entityId", ""];
    private _by = _m getOrDefault ["byName", _m getOrDefault ["by", "?"]];
    private _now = diag_tickTime;
    private _seen = missionNamespace getVariable ["EEM_overAt", createHashMap];
    private _what = "";
    private _txt = "";
    private _dc = [];
    if (!(_uuid isEqualType "")) then { _uuid = ""; };
    if (!(_by isEqualType "")) then { _by = "?"; };
    if ((count _by) > 32) then { _by = _by select [0, 32]; };
    if (_uuid == "") exitWith {
        diag_log "[EEM] onOverridden: no entityId, nothing to say";
        false
    };
    if ((_now - (_seen getOrDefault [_uuid, -100])) < 3) exitWith { false };
    _seen set [_uuid, _now];
    if ((count _seen) > 200) then { _seen = createHashMap; };
    missionNamespace setVariable ["EEM_overAt", _seen];
    _what = [_uuid] call EEM_fnc_shortId;
    _dc = [_uuid] call EEM_fnc_dumpOfUuid;
    if ((count _dc) >= 2) then {
        if (((_dc select 0) isEqualType []) && {(count (_dc select 0)) >= 3}) then {
            if (((_dc select 0) select 2) isEqualType "") then { _what = (_dc select 0) select 2; };
        };
    };
    _txt = ["msg.overridden", _what, _by] call EEM_fnc_tr;
    diag_log text format ["[EEM] overridden: uuid=%1 by=%2 yourRev=%3 newRev=%4", _uuid, _by, _m getOrDefault ["yourRevision", "?"], _m getOrDefault ["revision", "?"]];
    if (is3DEN) then {
        [_txt, 1] call EEM_fnc_menuSay;
    };
    true
