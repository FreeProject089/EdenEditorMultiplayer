    // K5 save.sqm {}   "Save now as .sqm": the REAL Eden save.
    //
    //   [args] call EEM_fnc_saveSqm  ->  {ok, data:{name, folder}} | {ok:false, error, message}
    //
    // Eden has no scripted "save under this name": do3DENAction "MissionSave" writes
    // to the CURRENT mission file (the user's own scenario, never done here) and
    // "MissionSaveAs" opens Eden's own Save As window. So this puts the suggested
    // EEM_<session>_<branch> name on the clipboard and opens that window: the user
    // pastes the name and presses Save, and gets a normal mission folder with an
    // .sqm in the profile's missions folder. Nothing is written without that click.
    params [["_a", createHashMap, [createHashMap]]];
    private _name = "";
    private _folder = "";
    if (!is3DEN) exitWith {
        ["needs-eden", (["panel.msg.needsEden"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    _name = call EEM_fnc_saveName;
    copyToClipboard _name;
    do3DENAction "MissionSaveAs";
    _folder = format ["Documents\Arma 3 - Other Profiles\%1\missions", profileName];
    diag_log text format ["[EEM] saveSqm: Save As opened, suggested name %1 (on the clipboard)", _name];
    [createHashMapFromArray [["name", _name], ["folder", _folder]]] call EEM_fnc_actOk
