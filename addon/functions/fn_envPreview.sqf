    // Show a remote Environment (Intel) attribute in this Eden view at once.
    // set3DENMissionAttribute only stores the value: Eden's own preview runs from the
    // Environment dialog controls (3den.pbo Functions\fn_3DENIntel.sqf: setDate, skipTime,
    // setOvercast + forceWeatherChange, setFog, setRain, setWaves, setGusts, setWindStr,
    // setWindDir). Without this the peer saw the new weather or time only after opening and
    // validating the Environment window itself (two-PC run 2026-12-02).
    //   [key, value] call EEM_fnc_envPreview  ->  bool (true when a preview command ran)
    params [["_key", ""], ["_v", nil]];
    if (!is3DEN) exitWith { false };
    if (isNil "_v") exitWith { false };
    if (!(_key isEqualType "")) exitWith { false };
    // fn_3DENIntel: no preview while the map is open.
    if ((get3DENActionState "ToggleMap") > 0) exitWith {
        diag_log text format ["[EEM] envPreview: %1 stored, preview skipped (map open)", _key];
        false
    };
    private _num = { params ["_x0"]; if (_x0 isEqualType 0) exitWith { finite _x0 }; false };
    private _done = false;
    switch (_key) do {
        case "IntelTime": {
            // Hours (the dialog slider works in seconds and stores hours).
            if ([_v] call _num) then { skipTime ((_v - daytime) % 24); _done = true; };
        };
        case "IntelDate": {
            if ((_v isEqualType []) && {(count _v) >= 3} && {(((_v select [0, 3]) findIf { !(_x isEqualType 0) }) < 0)}) then {
                private _d = [(_v select 0), (_v select 1), (_v select 2), (date select 3), (date select 4)];
                setDate _d;
                _done = true;
            };
        };
        case "IntelWeatherStart": {
            if ([_v] call _num) then {
                missionNamespace setVariable ["bis_fnc_3DENIntel_Overcast", _v];
                0 setOvercast _v;
                forceWeatherChange;
                _done = true;
            };
        };
        case "IntelFogStart": {
            if (([_v] call _num) || {(_v isEqualType []) && {(count _v) == 3}}) then { 0 setFog _v; _done = true; };
        };
        case "IntelRainStart": { if ([_v] call _num) then { 0 setRain _v; _done = true; }; };
        case "IntelWavesStart": { if ([_v] call _num) then { 0 setWaves _v; _done = true; }; };
        case "IntelWindStart": { if ([_v] call _num) then { 0 setWindStr _v; _done = true; }; };
        case "IntelWindGustStart": { if ([_v] call _num) then { 0 setGusts _v; _done = true; }; };
        case "IntelWindDirectionStart": { if ([_v] call _num) then { 1 setWindDir _v; _done = true; }; };
        default {};
    };
    if (_done) then { diag_log text format ["[EEM] envPreview: %1 shown in this view", _key]; };
    _done
