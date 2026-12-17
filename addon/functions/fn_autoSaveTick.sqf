    // One decision of the auto-save loop.
    //   [] call EEM_fnc_autoSaveTick  ->  "off" | "no-session" | "server-auto" | "not-host" | "wait" | "unchanged" | "saved"
    // Only the host (it holds the join code) asks for a version, once the interval has
    // passed and the mission changed since the last auto-save.
    // The same 20 s loop keeps the local mission.sqm ("copy on this PC", fn_localCopyRun):
    // a different thing from the server version decided below.
    ["interval"] call EEM_fnc_localCopyRun;
    private _min = 0;
    private _sid = "";
    private _due = 0;
    private _rev = 0;
    private _a = createHashMap;
    _min = profileNamespace getVariable ["EEM_autoSaveMin", 0];
    if !(_min isEqualType 0) then { _min = 0; };
    if (_min <= 0) exitWith { "off" };
    _sid = call EEM_fnc_actSid;
    if (_sid == "") exitWith { "no-session" };
    // A server with the "projects" feature takes its own checkpoints (docs/PROJECTS.md section 5):
    // no periodic named version from the client, which the server would keep forever.
    if ((missionNamespace getVariable ["EEM_serverProjects", false]) isEqualTo true) exitWith { "server-auto" };
    if ((missionNamespace getVariable ["EEM_joinCode", ""]) == "") exitWith { "not-host" };
    _due = (missionNamespace getVariable ["EEM_autoSaveAt", 0]) + (_min * 60);
    if (diag_tickTime < _due) exitWith { "wait" };
    missionNamespace setVariable ["EEM_autoSaveAt", diag_tickTime];
    _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    if (_rev isEqualTo (missionNamespace getVariable ["EEM_autoSaveRev", -1])) exitWith { "unchanged" };
    missionNamespace setVariable ["EEM_autoSaveRev", _rev];
    _a = createHashMapFromArray [["label", "auto-save"]];
    [_a] call EEM_fnc_actSnapshotSave;
    diag_log text format ["[EEM] autoSaveTick: version asked at r%1", _rev];
    "saved"
