    // Is the world named by the launch intent installed?
    //   [world] call EEM_fnc_intentWorld  ->  [ok, reason]
    // Pure (config read only), so the autotest can call it without leaving Eden.
    params ["_w"];
    private _res = [false, "no world"];
    if (!(_w isEqualType "")) exitWith { diag_log "[EEM] intentWorld: world is not text"; [false, "world is not text"] };
    if (_w == "") exitWith { diag_log "[EEM] intentWorld: no world in the intent"; [false, "no world in the intent"] };
    if (!(isClass (configFile >> "CfgWorlds" >> _w))) exitWith {
        diag_log text format ["[EEM] intentWorld: world %1 is not installed (no CfgWorlds class)", _w];
        [false, "world not installed (missing map mod?)"]
    };
    _res = [true, "ok"];
    _res
