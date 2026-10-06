    // K5 save.list {}   the local backups, newest first.
    //
    //   [args] call EEM_fnc_saveList  ->  {ok, data:{backups:[{id, session, branch, revision, at, world, count, total}], name, folder}}
    //
    // The entities stay in the profile: the page only needs the rows.
    params [["_a", createHashMap, [createHashMap]]];
    private _list = [];
    private _rows = [];
    private _folder = "";
    private _m = createHashMap;
    _list = profileNamespace getVariable ["EEM_backups", []];
    if !(_list isEqualType []) then { _list = []; };
    {
        if ((_x isEqualType []) && {(count _x) >= 9}) then {
            _m = createHashMapFromArray [["id", _x select 0], ["session", _x select 1], ["branch", _x select 2], ["revision", _x select 3], ["at", _x select 4], ["world", _x select 5], ["count", _x select 6], ["total", _x select 7]];
            _rows pushBack _m;
        };
    } forEach _list;
    reverse _rows;
    _folder = format ["Documents\Arma 3 - Other Profiles\%1\missions", profileName];
    [createHashMapFromArray [["backups", _rows], ["name", call EEM_fnc_saveName], ["folder", _folder]]] call EEM_fnc_actOk
