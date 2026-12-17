    // The terrain behind a world name.
    //   [world] call EEM_fnc_terrainInfo  ->  {world, installed, description, mod, workshopId}
    // `world` is the CfgWorlds class spelling when the terrain is installed. `mod` is the mod whose
    // config defines it, "" for the base game and Bohemia DLC (the filter of fn_classMod); Creator
    // DLC keeps its name. `workshopId` is matched in getLoadedModsInfo as in fn_requiredMods.
    // configSourceMod on a CfgWorlds class has not been measured in the engine.
    params [["_w", "", [""]]];
    private _out = createHashMapFromArray [["world", _w], ["installed", false], ["description", ""], ["mod", ""], ["workshopId", ""]];
    if (_w == "") exitWith { diag_log "[EEM] terrainInfo: no world name given"; _out };
    private _cfg = configFile >> "CfgWorlds" >> _w;
    if (!isClass _cfg) exitWith { diag_log text format ["[EEM] terrainInfo: %1 is not in CfgWorlds here", _w]; _out };
    _out set ["world", configName _cfg];
    _out set ["installed", true];
    _out set ["description", getText (_cfg >> "description")];
    private _mod = configSourceMod _cfg;
    if !(_mod isEqualType "") then { _mod = ""; };
    private _low = toLower _mod;
    if (_low in ["a3", "arma 3", "arma3", "curator", "kart", "heli", "mark", "expansion", "jets", "argo", "orange", "tacops", "tank", "enoch", "contact", "aow", "dlcbundle", "dlcbundle2"]) then { _mod = ""; };
    // A mod flagged defaultMod ships with the game: counted as base too.
    if (_mod != "") then {
        private _mp = modParams [_mod, ["defaultMod"]];
        if ((_mp isEqualType []) && {(count _mp) > 0} && {((_mp select 0) isEqualTo true)}) then { _mod = ""; };
    };
    if (_mod == "") exitWith { _out };
    _out set ["mod", _mod];
    private _want = toLower _mod;
    if ((_want select [0, 1]) == "@") then { _want = _want select [1]; };
    private _id = "";
    private _k = "";
    {
        if ((_id == "") && {_x isEqualType []} && {(count _x) >= 8}) then {
            private _cand = _x select 7;
            if (_cand isEqualType 0) then { _cand = str _cand; };
            {
                _k = "";
                if (_x isEqualType "") then { _k = toLower _x; };
                if ((_k select [0, 1]) == "@") then { _k = _k select [1]; };
                if ((_k != "") && {_k isEqualTo _want} && {[_cand] call EEM_fnc_workshopIdOk}) then { _id = _cand; };
            } forEach [(_x select 0), (_x select 1)];
        };
    } forEach getLoadedModsInfo;
    _out set ["workshopId", _id];
    _out
