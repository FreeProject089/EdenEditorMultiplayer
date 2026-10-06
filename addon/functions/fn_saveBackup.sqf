    // K5 save.backup {}   "Back up now": one local backup, immediately.
    //
    //   [args] call EEM_fnc_saveBackup  ->  {ok, data:{count}} | {ok:false, error, message}
    params [["_a", createHashMap, [createHashMap]]];
    private _done = false;
    private _list = [];
    isNil { _done = ["manual"] call EEM_fnc_backupNow; };
    if (!_done) exitWith {
        ["backup-failed", (["act.saveBackupFailed"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    _list = profileNamespace getVariable ["EEM_backups", []];
    [createHashMapFromArray [["count", count _list]]] call EEM_fnc_actOk
