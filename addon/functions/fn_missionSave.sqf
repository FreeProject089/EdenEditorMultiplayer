    // "Save mission (starts file sync)": mission files bind to a saved folder only.
    //   [] call EEM_fnc_missionSave  ->  bool (true = a save was asked for)
    // Eden has no scripted "save as <name>" command: do3DENAction "MissionSave" saves a mission
    // that has a folder, and for one never saved it is expected to open Eden's Save As dialog
    // (NOT confirmed in a real run). The suggested name (the session title) is shown to the
    // player. Binding then happens by itself: OnMissionSave and the 3 s folder watcher of
    // init3DEN call fn_mfileBind, which is idempotent.
    if (!is3DEN) exitWith { diag_log "[EEM] missionSave: not in Eden, nothing to save"; false };
    private _had = (missionName != "") && {((getMissionPath "") != "")};
    private _sug = missionNamespace getVariable ["EEM_sessionTitle", ""];
    if (!(_sug isEqualType "") || {_sug == ""}) then { _sug = missionNamespace getVariable ["EEM_sessionId", "eem"]; };
    diag_log text format ["[EEM] missionSave: saved before=%1 name='%2' terrain=%3, MissionSave asked (suggested name %4.%3)", _had, missionName, worldName, _sug];
    do3DENAction "MissionSave";
    if (_had) then {
        [] spawn { uiSleep 1; [] call EEM_fnc_mfileBind; };
        [(["msg.missionSaved", missionName] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    } else {
        [(["msg.missionSaveAs", _sug, worldName] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };
    true
