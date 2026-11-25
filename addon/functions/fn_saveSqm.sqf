    // save.sqm {}: "Save now as .sqm", through Eden's own Save As window.
    //   [args] call EEM_fnc_saveSqm  ->  {ok, data:{name, folder}} | {ok:false, error, message}
    // Eden cannot save under a given name from script ("MissionSave" would overwrite the
    // user's own mission file), so the suggested name goes on the clipboard and the user
    // pastes it. Nothing is written without that click.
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
