    // Panel action `save.mission`: "Save", the Eden mission on this PC (docs/PROJECTS.md section 15).
    //   [args] call EEM_fnc_actSaveMission  ->  {ok, data:{action, state}}
    // In a session: fn_localCopySaveNow ("save" into EEM's own folder, "ask" opens Save As with a free
    // name, never over a folder EEM does not own). Outside a session: Eden's own save of the loaded
    // mission (action "eden").
    params [["_a", createHashMap, [createHashMap]]];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if !(_sid isEqualType "") then { _sid = ""; };
    private _act = "eden";
    if (_sid == "") then {
        diag_log text format ["[EEM] actSaveMission: no session, Eden saves '%1' (%2) itself", missionName, worldName];
        do3DENAction "MissionSave";
    } else {
        _act = call EEM_fnc_localCopySaveNow;
    };
    [createHashMapFromArray [["action", _act], ["state", (call EEM_fnc_saveState)]]] call EEM_fnc_actOk
