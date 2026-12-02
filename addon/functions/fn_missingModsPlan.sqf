    // "Get the missing mods": which Workshop pages to open. Pure (AT140).
    //   [mods, required] call EEM_fnc_missingModsPlan  ->  [[[mod, id], ...], [mod names shown only]]
    // mods: names of the mods this PC lacks (fn_missingCount). required: the session's
    // requiredMods ({mod|name, workshopId}, from the host's getLoadedModsInfo). Matched without
    // case and without a leading "@". At most 5 pages; a mod without a valid id, or past the
    // fifth, is only named.
    if ((count _this) < 2) exitWith { diag_log "[EEM] missingModsPlan: 2 arguments expected"; [[], []] };
    private _mods = _this select 0;
    private _req = _this select 1;
    if (!(_mods isEqualType [])) then { _mods = []; };
    if (!(_req isEqualType [])) then { _req = []; };
    private _ids = createHashMap;
    private _k = "";
    private _id = "";
    {
        if (_x isEqualType createHashMap) then {
            _k = _x getOrDefault ["mod", ""];
            if (!(_k isEqualType "") || {_k == ""}) then { _k = _x getOrDefault ["name", ""]; };
            _id = _x getOrDefault ["workshopId", ""];
            if ((_k isEqualType "") && {_k != ""} && {[_id] call EEM_fnc_workshopIdOk}) then {
                _k = toLower _k;
                if ((_k select [0, 1]) == "@") then { _k = _k select [1]; };
                _ids set [_k, _id];
            };
        };
    } forEach _req;
    private _open = [];
    private _named = [];
    {
        _k = "";
        if (_x isEqualType "") then { _k = toLower _x; };
        if ((_k select [0, 1]) == "@") then { _k = _k select [1]; };
        _id = _ids getOrDefault [_k, ""];
        if ((_id != "") && {(count _open) < 5}) then { _open pushBack [_x, _id]; } else { _named pushBack _x; };
    } forEach _mods;
    [_open, _named]
