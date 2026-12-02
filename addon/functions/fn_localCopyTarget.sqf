    // The folder name this PC keeps the session's mission under: [name, world].
    //   [] call EEM_fnc_localCopyTarget  ->  [name, world]  (name "" when there is no session)
    // 1. the host with a saved mission: its own name is the session's (its extension announces it);
    // 2. the mission the host announced (mfile.status field 4, "<name>.<world>");
    // 3. session.state missionFile (server: the announced mission, else a slug of the title);
    // 4. the slug of the session title (fn_missionSlug), for an older server.
    if ((missionNamespace getVariable ["EEM_sessionId", ""]) isEqualTo "") exitWith { ["", ""] };
    if (((missionNamespace getVariable ["EEM_mfHost", false]) isEqualTo true) && {missionName != ""}) exitWith { [missionName, worldName] };
    private _st = missionNamespace getVariable ["EEM_mfStatus", ""];
    private _f = [];
    private _nw = "";
    private _cut = -1;
    private _arr = [];
    if (_st isEqualType "") then { _f = _st splitString "|"; };
    if ((count _f) >= 5) then { _nw = _f select 4; };
    if ((_nw isEqualType "") && {_nw != "-"} && {_nw != ""}) then {
        _arr = toArray _nw;
        for "_i" from ((count _arr) - 1) to 0 step -1 do { if ((_cut < 0) && {(_arr select _i) == 46}) then { _cut = _i; }; };
    };
    if (_cut > 0) exitWith { [(_nw select [0, _cut]), (_nw select [_cut + 1])] };
    private _mf = missionNamespace getVariable ["EEM_missionFile", createHashMap];
    if ((_mf isEqualType createHashMap) && {((_mf getOrDefault ["name", ""]) isEqualType "")} && {(_mf getOrDefault ["name", ""]) != ""}) exitWith {
        private _w = _mf getOrDefault ["world", ""];
        if (!(_w isEqualType "") || {_w == ""}) then { _w = worldName; };
        [(_mf get "name"), _w]
    };
    private _title = missionNamespace getVariable ["EEM_sessionTitle", ""];
    if (!(_title isEqualType "") || {_title == ""}) then { _title = missionNamespace getVariable ["EEM_sessionId", ""]; };
    [([_title] call EEM_fnc_missionSlug), worldName]
