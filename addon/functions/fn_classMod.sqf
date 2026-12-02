    // The mod that defines a class, '' for vanilla or when it cannot be told.
    //   [kind, class] call EEM_fnc_classMod  ->  "rhsusf" | ""
    // The base game reports "A3" or nothing; both become ''. Official Bohemia DLC (jets, tank,
    // enoch...) becomes '' too: every Arma 3 install has the DLC data, ownership only limits
    // play, so a DLC is never "required content" (0.5.0 reported "jets missing" to owners).
    // Creator DLC (gm, vn, csla, ws, spe, ef, rf) is a separate download and keeps its name.
    // Cached per class: a large paste asks about only a handful of classes.
    // The exact strings configSourceMod returns have not been checked in the engine.
    params [["_kind", "", [""]], ["_class", "", [""]]];
    private _root = [_kind] call EEM_fnc_classRoot;
    if (_root == "") exitWith { "" };
    private _cache = missionNamespace getVariable ["EEM_classModCache", createHashMap];
    missionNamespace setVariable ["EEM_classModCache", _cache];
    private _key = _root + "/" + _class;
    private _hit = _cache getOrDefault [_key, nil];
    if (!isNil "_hit") exitWith { _hit };
    private _mod = "";
    private _cfg = configFile >> _root >> _class;
    if (isClass _cfg) then {
        _mod = configSourceMod _cfg;
        if !(_mod isEqualType "") then { _mod = ""; };
        private _low = toLower _mod;
        if (_low in ["a3", "arma 3", "arma3", "curator", "kart", "heli", "mark", "expansion", "jets", "argo", "orange", "tacops", "tank", "enoch", "contact", "aow", "dlcbundle", "dlcbundle2"]) then { _mod = ""; };
        // Any other mod the engine flags as part of the game (modParams defaultMod) as well.
        if (_mod != "") then {
            private _mp = modParams [_mod, ["defaultMod"]];
            if ((_mp isEqualType []) && {(count _mp) > 0} && {((_mp select 0) isEqualTo true)}) then { _mod = ""; };
        };
    };
    _cache set [_key, _mod];
    _mod
