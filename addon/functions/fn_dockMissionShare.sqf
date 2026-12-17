    // After a mission New / Load while in a session (init3DEN sets EEM_missionChanged "new"/"load"):
    //   ["share"] call EEM_fnc_dockMissionShare   make the mission open here the session mission
    //   ["keep"]  call EEM_fnc_dockMissionShare   keep the session mission, stop asking
    // The sync work is EEM_fnc_missionShare / EEM_fnc_missionKeep. A build without them gets a
    // note saying what to do by hand. EEM_missionChanged is cleared here once handled.
    //   -> true when handled
    params [["_mode", "share", [""]]];
    private _was = missionNamespace getVariable ["EEM_missionChanged", ""];
    if (_mode == "keep") exitWith {
        missionNamespace setVariable ["EEM_missionChanged", ""];
        if (!isNil "EEM_fnc_missionKeep") then {
            [] call EEM_fnc_missionKeep;
            diag_log text format ["[EEM] dockMissionShare: keep (was %1), EEM_fnc_missionKeep called", _was];
        } else {
            diag_log text format ["[EEM] dockMissionShare: keep (was %1), no EEM_fnc_missionKeep, flag cleared only", _was];
        };
        [(["dock.mission.kept"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        true
    };
    if (isNil "EEM_fnc_missionShare") exitWith {
        diag_log text format ["[EEM] dockMissionShare: EEM_fnc_missionShare is not in this build (flag %1 kept)", _was];
        [(["dock.mission.shareMissing"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        false
    };
    private _ok = [] call EEM_fnc_missionShare;
    if (isNil "_ok") then { _ok = false; };
    if (_ok isEqualTo true) then { missionNamespace setVariable ["EEM_missionChanged", ""]; };
    diag_log text format ["[EEM] dockMissionShare: share (was %1) -> %2", _was, _ok];
    [(["dock.mission.shareSent"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
    _ok isEqualTo true
