    // "Save mission": a saved mission folder is what the mission-file sync binds to.
    //   [] call EEM_fnc_dockMissionSave  ->  true when a save was asked for
    // EEM_fnc_missionSave (sync side) saves and starts the file sync. Until it exists, Eden's own
    // Save runs (Save As for a mission never saved); the 3 s folder watcher of init3DEN then binds.
    if (!is3DEN) exitWith {
        diag_log "[EEM] dockMissionSave: not in Eden, nothing to save";
        false
    };
    if (!isNil "EEM_fnc_missionSave") exitWith {
        private _ok = [] call EEM_fnc_missionSave;
        if (isNil "_ok") then { _ok = false; };
        diag_log text format ["[EEM] dockMissionSave: EEM_fnc_missionSave -> %1", _ok];
        [(["dock.mission.saveSent"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        _ok isEqualTo true
    };
    diag_log "[EEM] dockMissionSave: no EEM_fnc_missionSave in this build, Eden Save opened instead";
    do3DENAction "MissionSave";
    [(["dock.mission.saveOpened"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
    true
