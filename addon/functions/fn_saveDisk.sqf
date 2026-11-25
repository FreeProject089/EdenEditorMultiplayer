    // "Save the mission to disk": open Eden's Save As with a name for this revision.
    //   [args] call EEM_fnc_saveDisk  ->  {ok, data:{name, backup}} | {ok:false, error, message}
    // Eden cannot save under a given name from script ("MissionSave" would overwrite the
    // user's own mission file), so EEM_<session>_r<revision> goes on the clipboard for the
    // user to paste. A local backup is stored first.
    params [["_a", createHashMap, [createHashMap]]];
    private _name = "";
    private _sid = "";
    private _rev = 0;
    private _done = false;
    if (!is3DEN) exitWith {
        ["needs-eden", (["panel.msg.needsEden"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    _sid = call EEM_fnc_actSid;
    if (_sid == "") then { _sid = "local"; };
    _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    _name = format ["EEM_%1_r%2", _sid, _rev];
    if ((count _name) > 60) then { _name = _name select [0, 60]; };
    copyToClipboard _name;
    isNil { _done = ["manual"] call EEM_fnc_backupNow; };
    do3DENAction "MissionSaveAs";
    diag_log text format ["[EEM] saveDisk: Save As opened, name %1 on the clipboard, backup=%2", _name, _done];
    [createHashMapFromArray [["name", _name], ["backup", _done]]] call EEM_fnc_actOk
