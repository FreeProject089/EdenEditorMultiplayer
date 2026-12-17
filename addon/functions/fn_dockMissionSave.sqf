    // "Save the mission to disk": one save, and the result line says where it goes.
    //   [] call EEM_fnc_dockMissionSave  ->  true when a save was asked for
    // In a session the mission is kept under the session's name (EEM_fnc_localCopySaveNow, which
    // opens Save As prefilled when the folder is not ours yet). Out of a session, or in a build
    // without it, Eden's own Save runs (Save As for a mission never saved).
    if (!is3DEN) exitWith {
        diag_log "[EEM] dockMissionSave: not in Eden, nothing to save";
        false
    };
    [(["dock.mission.saveSent"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
    uiNamespace setVariable ["EEM_dockSaving", diag_tickTime];
    private _tg = ["", ""];
    if ((call EEM_fnc_actSid) != "") then { _tg = call EEM_fnc_localCopyTarget; };
    private _r = "";
    if ((_tg select 0) != "") then { _r = ["EEM_fnc_localCopySaveNow", [], ""] call EEM_fnc_dockHook; };
    if (!(_r isEqualType "")) then { _r = ""; };
    if (_r == "save") exitWith {
        [(["dock.mission.savingAs", _tg select 0, _tg select 1] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        true
    };
    if (_r == "ask") exitWith {
        [(["dock.mission.saveAs", _tg select 0, _tg select 1] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        true
    };
    if (_r in ["skip", "wait"]) exitWith {
        diag_log text format ["[EEM] dockMissionSave: localCopySaveNow answered %1", _r];
        [(["dock.mission.saveWait"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        false
    };
    if (missionName == "") then {
        [(["dock.mission.saveOpened"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
    } else {
        [(["dock.mission.savingAs", missionName, worldName] call EEM_fnc_tr)] call EEM_fnc_dockNote;
    };
    if (!isNil "EEM_fnc_missionSave") exitWith {
        diag_log "[EEM] dockMissionSave: EEM_fnc_missionSave";
        ([] call EEM_fnc_missionSave) isEqualTo true
    };
    diag_log "[EEM] dockMissionSave: Eden Save";
    do3DENAction "MissionSave";
    true
