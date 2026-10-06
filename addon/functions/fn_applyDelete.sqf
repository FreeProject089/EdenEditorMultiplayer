    params ["_uuid"];
    private _ent = [_uuid] call EEM_fnc_edenAny;
    // Idempotent, and never silent (AGENTS 4.7 rule 4: an empty exitWith on the
    // apply path is a no-op with no evidence). An unresolved entity is already
    // gone (or never arrived); its stale identity mapping is dropped.
    // A wanted group that never materialised has nothing to delete: drop the want.
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    if (_uuid in _wants) then {
        _wants deleteAt _uuid;
        missionNamespace setVariable ["EEM_groupWants", _wants];
        diag_log text format ["[EEM] applyDelete: wanted group %1 dropped", _uuid];
    };
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] applyDelete SKIP uuid=%1 (entity unresolved, already gone)", _uuid];
        [_uuid] call EEM_fnc_forgetEntity;
    };
    private _edenId = get3DENEntityID _ent;
    delete3DENEntities [_ent];
    [_uuid] call EEM_fnc_forgetEntity;
    // Drop the baseline record too, or the next diff reports a deletion of an
    // entity that a remote op already deleted.
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    missionNamespace setVariable ["EEM_baseline", _base];
    private _bkey = str _edenId;
    if (_bkey in _base) then { _base deleteAt _bkey; };
