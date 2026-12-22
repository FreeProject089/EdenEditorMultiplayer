    // Keep a copy of everything in this Eden before EEM replaces it (restore, join, branch
    // switch, resync). Steam report: "took a bunch of snapshots, deleted markers, then deleted
    // all of my triggers"; user report: joining a session restored an empty version and the
    // member's 61 entities were gone. Every copy is a new entry, never overwritten; the 5
    // newest are kept in the Arma profile (outside every mission folder).
    //   [why] call EEM_fnc_safetyCopy  ->  copy id ("" when the scene is empty)
    //   why: "restore", "resync", "move" (Eden is about to leave for the session's terrain), or "manual" (the dock's Copy now, which says nothing in the chat)
    // profileNamespace EEM_safetyCopies: [[id, time, why, world, mission, count, records], ...]
    // record: [catIndex, kind, class, position, rotation, name, init, layer, ext]
    // Kept: objects (units included), triggers, logics/modules, markers. Not kept: groups and
    // waypoints, which only exist through their units. Put back with [id] call EEM_fnc_safetyRestore.
    params [["_why", "restore", [""]]];
    if (!is3DEN) exitWith { "" };
    private _all = all3DENEntities;
    private _recs = [];
    // Code (trigger conditions, statements) is read for this local copy whatever the session's
    // code sync: nothing here is sent. Asked per read (fn_hashAny's third argument), never by
    // turning the global gate on: a frame handled while it was on would have run shared code.
    for "_ci" from 0 to ((count _all) - 1) do {
        private _list = _all select _ci;
        private _kind = [_ci] call EEM_fnc_kindAt;
        if ((_list isEqualType []) && {_kind in ["Object", "Trigger", "Logic", "Marker"]}) then {
            {
                if ((count _recs) < 4000) then {
                    private _ok = (_x isEqualType objNull) || {(_x isEqualType "") && {_x != ""}};
                    if ((_x isEqualType objNull) && {isNull _x}) then { _ok = false; };
                    if (_ok) then {
                        private _h = [_x, _ci, true] call EEM_fnc_hashAny;
                        private _d = _h select 1;
                        private _lay = "";
                        if (_x isEqualType objNull) then { _lay = [_x] call EEM_fnc_layerPath; };
                        _recs pushBack [_ci, _kind, _d select 2, _d select 0, _d select 1, _d select 3, _d select 5, _lay, _d select 6];
                    };
                };
            } forEach _list;
        };
    };
    if ((count _recs) == 0) exitWith {
        diag_log text format ["[EEM] safetyCopy(%1): the scene is empty, nothing kept", _why];
        ""
    };
    private _copies = profileNamespace getVariable ["EEM_safetyCopies", []];
    if (!(_copies isEqualType [])) then { _copies = []; };
    // The same scene kept less than 2 min ago (repeated branch switches): not kept twice.
    private _last = uiNamespace getVariable ["EEM_safetyLastSig", []];
    // Over every record (position, class, name, init lengths): a move, an add, a delete or a
    // class change between two restores makes a new copy.
    private _sum = 0;
    {
        private _rp = _x select 3;
        if ((_rp isEqualType []) && {(count _rp) == 3} && {({_x isEqualType 0} count _rp) == 3}) then { _sum = _sum + (_rp select 0) + ((_rp select 1) * 3) + ((_rp select 2) * 7); };
        _sum = _sum + (count str (_x select 2)) + ((count str (_x select 5)) * 11) + ((count str (_x select 6)) * 13);
    } forEach _recs;
    private _sig = [missionName, worldName, count _recs, _sum];
    if (((count _last) == 2) && {((_last select 0) isEqualTo _sig)} && {(diag_tickTime - (_last select 1)) < 120}) exitWith {
        diag_log text format ["[EEM] safetyCopy(%1): same scene as the copy of %2 s ago, not kept twice", _why, round (diag_tickTime - (_last select 1))];
        ""
    };
    uiNamespace setVariable ["EEM_safetyLastSig", [_sig, diag_tickTime]];
    private _n = (profileNamespace getVariable ["EEM_safetySeq", 0]) + 1;
    profileNamespace setVariable ["EEM_safetySeq", _n];
    private _lt = systemTime;
    private _ts = format ["%1-%2-%3 %4:%5:%6", _lt select 0, _lt select 1, _lt select 2, _lt select 3, _lt select 4, _lt select 5];
    private _id = format ["safe%1", _n];
    _copies pushBack [_id, _ts, _why, worldName, missionName, count _recs, _recs];
    while {(count _copies) > 5} do { _copies deleteAt 0; };
    profileNamespace setVariable ["EEM_safetyCopies", _copies];
    saveProfileNamespace;
    uiNamespace setVariable ["EEM_safetyLast", [_id, count _recs, _ts, _why]];
    diag_log text format ["[EEM] safetyCopy(%1): %2 kept %3 entities of '%4' (%5) in the Arma profile", _why, _id, count _recs, missionName, worldName];
    if (_why != "manual") then { systemChat (["msg.safetyCopy", _id, count _recs] call EEM_fnc_tr); };
    _id
