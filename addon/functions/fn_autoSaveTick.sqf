    // One decision of the auto-save loop.
    //
    //   [] call EEM_fnc_autoSaveTick  ->  String
    //
    // "off" | "no-session" | "not-host" | "wait" | "unchanged" | "saved". A version is asked of
    // the server only by the HOST game (it holds the join code of the session it created),
    // when the interval has passed AND the mission moved since the last auto-save.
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
