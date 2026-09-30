    // The mod that defines a class, '' for vanilla (and for what cannot be told).
    //
    //   [kind, class] call EEM_fnc_classMod  ->  "rhsusf" | ""
    //
    // configSourceMod names the addon a config class came from. The base game
    // reports "A3" (or nothing); both mean "no extra content needed", and the
    // contract (K2) wants '' for that, so a mod list never says "A3 needed".
    // Official DLC keeps its own name on purpose: a client without the DLC is in
    // the same position as one without a workshop mod.
    //
    // Cached per class: a paste of 300 objects asks about a handful of classes and
    // each answer used to be a config walk on the frame thread.
    // UNVERIFIED without an Arma run: the exact strings configSourceMod returns.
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
