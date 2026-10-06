    // K5 save.restore {id}   put a local backup back into the scene, to host from it.
    //
    //   [args] call EEM_fnc_saveRestore  ->  {ok, data:{created, skipped, host:true}} | {ok:false, error, message}
    //
    // Only OUTSIDE a session: inside one every created object would be announced
    // to the others as an edit. The objects are created in the current scene
    // (a class this installation does not have is skipped and counted); the page
    // then offers Host, which starts a NEW session from what the scene now holds.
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
            _e = create3DENEntity ["Object", _x select 0, _x select 1];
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
