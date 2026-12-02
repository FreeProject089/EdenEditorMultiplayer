    // save.restore {id}: put a local backup back into the scene, to host a new session from it.
    //   [args] call EEM_fnc_saveRestore  ->  {ok, data:{created, skipped, host:true}} | {ok:false, error, message}
    // Refused inside a session, where every created object would be announced as an edit.
    // Classes this installation lacks are skipped and counted.
    params [["_a", createHashMap, [createHashMap]]];
    private _want = "";
    private _list = [];
    private _rec = [];
    private _created = 0;
    private _skipped = 0;
    private _ok = false;
    private _e = objNull;
    if (!is3DEN) exitWith {
        ["needs-eden", (["panel.msg.needsEden"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    _want = [_a, "id", ""] call EEM_fnc_actArg;
    if (_want == "") exitWith {
        ["bad-id", (["act.saveBadId"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if ((call EEM_fnc_actSid) != "") exitWith {
        ["in-session", (["act.saveInSession"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    _list = profileNamespace getVariable ["EEM_backups", []];
    if !(_list isEqualType []) then { _list = []; };
    {
        if ((_x isEqualType []) && {(count _x) >= 9} && {((_x select 0) isEqualTo _want)}) then { _rec = _x; };
    } forEach _list;
    if ((count _rec) == 0) exitWith {
        ["no-backup", (["act.saveNoBackup"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    {
        _ok = ["Object", _x select 0] call EEM_fnc_classAvailable;
        if (_ok) then {
            // A vehicle comes back empty (4th argument isEmpty): its crew units are records of
            // the backup too, so Eden's own crew would double them (as in fn_applyCreate).
            private _isVeh = ((_x select 0) isKindOf "AllVehicles") && {!((_x select 0) isKindOf "CAManBase")};
            if (_isVeh) then { _e = create3DENEntity ["Object", _x select 0, _x select 1, true]; };
            if (!_isVeh) then { _e = create3DENEntity ["Object", _x select 0, _x select 1]; };
            if (isNil "_e") then { _e = objNull; };
            if (isNull _e) then {
                _skipped = _skipped + 1;
            } else {
                [_e, "rotation", _x select 2] call EEM_fnc_setAttrSafe;
                _created = _created + 1;
            };
        } else {
            _skipped = _skipped + 1;
        };
    } forEach (_rec select 8);
    diag_log text format ["[EEM] saveRestore: %1 created=%2 skipped=%3", _want, _created, _skipped];
    [createHashMapFromArray [["created", _created], ["skipped", _skipped], ["host", true]]] call EEM_fnc_actOk
