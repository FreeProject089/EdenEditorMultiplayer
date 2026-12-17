    // Select the entity of an unsynced row in Eden and bring the camera to it.
    //   [key] call EEM_fnc_unsyncedFocus  ->  true when the entity was found
    // key: a row key "scope|prop" from fn_unsyncedList, or a bare uuid. Mission, session and mod
    // rows have no entity: false, with a log line.
    params [["_key", "", [""]]];
    if (!is3DEN) exitWith { diag_log "[EEM] unsyncedFocus: not in Eden"; false };
    private _uuid = (_key splitString "|") param [0, ""];
    if ((_uuid == "") || {_uuid in ["mission", "session", "mod"]} || {(_uuid find "session:") == 0}) exitWith { diag_log text format ["[EEM] unsyncedFocus: %1 has no entity", _key]; false };
    private _ent = [_uuid] call EEM_fnc_edenAny;
    if (!([_ent] call EEM_fnc_entAlive)) exitWith { diag_log text format ["[EEM] unsyncedFocus: %1 is not in this scene any more", _uuid]; false };
    private _sel = [_ent];
    set3DENSelected _sel;
    private _pos = [_ent, "position", []] call EEM_fnc_attrOr;
    if (!((_pos isEqualType []) && {(count _pos) >= 2})) exitWith { diag_log text format ["[EEM] unsyncedFocus: %1 selected, no position to look at", _uuid]; true };
    if ((count _pos) == 2) then { _pos = [(_pos select 0), (_pos select 1), 0]; };
    // Eden positions are above terrain level; the camera wants ASL.
    private _asl = AGLToASL _pos;
    private _cam = get3DENCamera;
    // Declare, then compute on the next line: the form AGENTS.md 4.15 recommends. Keep it.
    private _eye = [0, 0, 0];
    _eye = _asl vectorAdd [0, -14, 9];
    private _dir = [0, 1, 0];
    _dir = vectorNormalized (_asl vectorDiff _eye);
    _cam setPosASL _eye;
    _cam setVectorDirAndUp [_dir, [0, 0, 1]];
    diag_log text format ["[EEM] unsyncedFocus: %1 selected, camera moved", _uuid];
    true
