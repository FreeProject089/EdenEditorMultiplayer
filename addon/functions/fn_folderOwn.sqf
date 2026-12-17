    // Mission folders EEM created for a session or a project, kept in the Arma profile so the
    // record survives a restart (docs/PROJECTS.md section 15).
    //   ["mark", name, world] call EEM_fnc_folderOwn  ->  true
    //   ["is", name, world] call EEM_fnc_folderOwn    ->  bool: created for this session or project
    //   ["list"] call EEM_fnc_folderOwn               ->  [[key, sessionId, projectId, seq], ...]
    // profileNamespace EEM_ownedFolders: "<name>.<world>" lowercase -> [sessionId, projectId, seq].
    // At most 64; the oldest record goes first. A lost record only means the next save goes to
    // "<name>_eem": nothing is overwritten.
    params [["_mode", "is", [""]], ["_n", "", [""]], ["_w", "", [""]]];
    private _map = profileNamespace getVariable ["EEM_ownedFolders", createHashMap];
    if !(_map isEqualType createHashMap) then { _map = createHashMap; };
    if (_mode == "list") exitWith {
        private _rows = [];
        { if ((_y isEqualType []) && {(count _y) >= 3}) then { _rows pushBack ([_x] + _y); }; } forEach _map;
        _rows
    };
    if (_n == "") exitWith { diag_log text format ["[EEM] folderOwn(%1): no folder name", _mode]; false };
    private _key = toLower (_n + "." + _w);
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if !(_sid isEqualType "") then { _sid = ""; };
    private _prj = missionNamespace getVariable ["EEM_project", createHashMap];
    private _pid = "";
    if (_prj isEqualType createHashMap) then { _pid = _prj getOrDefault ["id", ""]; };
    if !(_pid isEqualType "") then { _pid = ""; };
    if (_mode == "is") exitWith {
        private _rec = _map getOrDefault [_key, []];
        if !(_rec isEqualType []) then { _rec = []; };
        ((count _rec) >= 3) && {((_sid != "") && {(_rec select 0) isEqualTo _sid}) || {(_pid != "") && {(_rec select 1) isEqualTo _pid}}}
    };
    if (_mode != "mark") exitWith { diag_log text format ["[EEM] folderOwn: unknown mode %1", _mode]; false };
    if ((_sid == "") && {_pid == ""}) exitWith { diag_log text format ["[EEM] folderOwn: %1 not recorded, no session", _key]; false };
    private _seq = (profileNamespace getVariable ["EEM_ownedSeq", 0]) + 1;
    profileNamespace setVariable ["EEM_ownedSeq", _seq];
    _map set [_key, [_sid, _pid, _seq]];
    while {(count _map) > 64} do {
        private _old = "";
        private _min = 1e12;
        { if ((_y isEqualType []) && {(count _y) >= 3} && {((_y select 2) isEqualType 0)} && {(_y select 2) < _min}) then { _min = _y select 2; _old = _x; }; } forEach _map;
        if (_old == "") then { _old = (keys _map) select 0; };
        _map deleteAt _old;
    };
    profileNamespace setVariable ["EEM_ownedFolders", _map];
    saveProfileNamespace;
    diag_log text format ["[EEM] folderOwn: %1 is EEM's folder for session %2 project %3", _key, _sid, _pid];
    true
