    // The session moved to a terrain (or content) this game does not have loaded.
    //   ["show", {world, mods:[...], message}] call EEM_fnc_dockWorldWarn   sync side: raise the warning
    //   ["switch"] / ["stay"] call EEM_fnc_dockWorldWarn                     the player's answer (Leave session stays the dock button)
    // The warning lives in EEM_worldWarn; fn_dockRefresh turns it into the banner and the
    // Switch map / Stay here row. The answer goes to EEM_fnc_worldFollow (switch) or
    // EEM_fnc_worldDetach (stay); a build without them falls back to the join-refusal handlers
    // (fn_worldSwitch, fn_worldStay).
    params [["_mode", "show", [""]], ["_info", createHashMap, [createHashMap]]];
    if (_mode == "show") exitWith {
        private _mods = _info getOrDefault ["mods", []];
        private _msg = _info getOrDefault ["message", ""];
        if (!(_mods isEqualType [])) then { _mods = []; };
        if (!(_msg isEqualType "")) then { _msg = ""; };
        if ((_msg == "") && {(count _mods) > 0}) then { _msg = ["ww.mods", _mods joinString ", "] call EEM_fnc_tr; };
        _info set ["message", _msg];
        missionNamespace setVariable ["EEM_worldWarn", _info];
        diag_log text format ["[EEM] dockWorldWarn: session on %1, mods %2", _info getOrDefault ["world", "?"], _mods];
        [(["dock.world.warn", _info getOrDefault ["world", "?"], _msg] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        true
    };
    private _w = missionNamespace getVariable ["EEM_worldWarn", createHashMap];
    missionNamespace setVariable ["EEM_worldWarn", createHashMap];
    diag_log text format ["[EEM] dockWorldWarn: answer %1 (warning was %2)", _mode, _w];
    if (_mode == "switch") exitWith {
        if (!isNil "EEM_fnc_worldFollow") then { [_w] call EEM_fnc_worldFollow; } else { [] call EEM_fnc_worldSwitch; };
        true
    };
    if (_mode == "stay") exitWith {
        if (!isNil "EEM_fnc_worldDetach") then { [_w] call EEM_fnc_worldDetach; } else { [] call EEM_fnc_worldStay; };
        true
    };
    diag_log text format ["[EEM] dockWorldWarn: unknown answer %1", _mode];
    false
