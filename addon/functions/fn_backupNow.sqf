    // Store one local backup of the session in the profile. Keeps the last 5.
    //
    //   [why] call EEM_fnc_backupNow  ->  Boolean (true = stored)
    //
    // why: "timer" | "leave" | "manual". The record is [id, session, branch, revision,
    // timeString, world, count, total, entities] in profileNamespace "EEM_backups",
    // oldest first. A timer backup is SKIPPED when nothing moved since the last one
    // (same session, branch and revision): an idle Eden does not rewrite the profile.
    // profileNamespace is small-data storage, hence the 1500-object cap and 5 slots;
    // the real .sqm comes from "Save as .sqm" (EEM_fnc_saveSqm).
    params [["_why", "timer", [""]]];
    private _sid = "";
    private _br = "main";
    private _rev = 0;
    private _list = [];
    private _n = 0;
    private _same = false;
    private _last = [];
    private _ents = [];
    private _total = 0;
    private _st = [];
    private _ts = "";
    private _mo = "";
    private _dd = "";
    private _hh = "";
    private _mi = "";
    private _yy = 0;
    private _id = "";
    private _seq = 0;
    if (!is3DEN) exitWith {
        diag_log text format ["[EEM] backupNow(%1): not in Eden, nothing stored", _why];
        false
    };
    _sid = call EEM_fnc_actSid;
    if ((_sid == "") && {_why != "manual"}) exitWith {
        diag_log text format ["[EEM] backupNow(%1): not in a session, nothing stored", _why];
        false
    };
    _br = missionNamespace getVariable ["EEM_branch", "main"];
    _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    _list = profileNamespace getVariable ["EEM_backups", []];
    if !(_list isEqualType []) then { _list = []; };
    _n = count _list;
    if ((_why == "timer") && {_n > 0}) then {
        _last = _list select (_n - 1);
        if ((_last isEqualType []) && {(count _last) >= 9}) then {
            _same = ((_last select 1) isEqualTo _sid) && {((_last select 2) isEqualTo _br)} && {((_last select 3) isEqualTo _rev)};
        };
    };
    if (_same) exitWith {
        diag_log text format ["[EEM] backupNow(timer): unchanged since r%1, skipped", _rev];
        false
    };
    _ents = call EEM_fnc_backupCapture;
    _total = count (all3DENEntities select 0);
    _st = systemTime;
    _mo = [_st select 1] call EEM_fnc_backupPad;
    _dd = [_st select 2] call EEM_fnc_backupPad;
    _hh = [_st select 3] call EEM_fnc_backupPad;
    _mi = [_st select 4] call EEM_fnc_backupPad;
    _yy = _st select 0;
    _ts = format ["%1-%2-%3 %4:%5", _yy, _mo, _dd, _hh, _mi];
    // A per-run counter keeps ids unique even for backups taken in the same second at the same revision.
    _seq = (missionNamespace getVariable ["EEM_backupSeq", 0]) + 1;
    missionNamespace setVariable ["EEM_backupSeq", _seq];
    _id = format ["b%1_%2_%3", round diag_tickTime, _rev, _seq];
    _list pushBack [_id, _sid, _br, _rev, _ts, worldName, count _ents, _total, _ents];
    while { (count _list) > 5 } do { _list deleteAt 0; };
    profileNamespace setVariable ["EEM_backups", _list];
    saveProfileNamespace;
    diag_log text format ["[EEM] backupNow(%1): stored %2 r%3 objects=%4/%5 kept=%6", _why, _id, _rev, count _ents, _total, count _list];
    true
