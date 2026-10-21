    // "Save the mission to disk": Eden Save As, named for the version.
    //
    //   [args] call EEM_fnc_saveDisk  ->  {ok, data:{name, backup}} | {ok:false, error, message}
    //
    // Eden has no scripted "save under this name" (do3DENAction "MissionSave" writes over the
    // user's own mission file and is never used here), so this puts the name
    // EEM_<session>_r<version> on the clipboard and opens the Eden Save As: the user pastes it and
    // presses Save, and gets a mission folder with an .sqm in the profile missions folder.
    // A local backup of the session is stored first, so the version also exists in the profile.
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
