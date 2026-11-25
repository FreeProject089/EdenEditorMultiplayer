    // The mod that defines a class, '' for vanilla or when it cannot be told.
    //   [kind, class] call EEM_fnc_classMod  ->  "rhsusf" | ""
    // The base game reports "A3" or nothing; both become '' so a mod list never says
    // "A3 needed". Official DLC keeps its name: missing a DLC is like missing a mod.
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
        if ((_low == "a3") || {_low == "arma 3"} || {_low == "arma3"}) then { _mod = ""; };
    };
    _cache set [_key, _mod];
    _mod
