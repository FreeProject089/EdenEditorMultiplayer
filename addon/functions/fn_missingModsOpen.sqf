    // Menu Mission files > "Get the missing mods": opens the Workshop page of each mod this PC
    // lacks (objects parked in EEM_missing) when the session knows its Workshop id.
    //   [] call EEM_fnc_missingModsOpen  ->  number of pages asked
    // Only a numeric id goes to the extension (url.workshop), which builds the https URL on a fixed
    // host: nothing from the wire is ever opened as a URL. A mod with no known id is named only.
    private _miss = missionNamespace getVariable ["EEM_missing", createHashMap];
    private _sum = [_miss] call EEM_fnc_missingCount;
    if ((_sum select 0) == 0) exitWith {
        diag_log "[EEM] missingModsOpen: no parked object, nothing to open";
        [(["msg.modsNone"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        0
    };
    private _plan = [(_sum select 2), (missionNamespace getVariable ["EEM_requiredMods", []])] call EEM_fnc_missingModsPlan;
    private _opened = [];
    private _named = +(_plan select 1);
    private _r = [];
    private _a = "";
    {
        _r = "EEM" callExtension ["url.workshop", [(_x select 1)]];
        _a = "";
        if ((_r isEqualType []) && {(count _r) > 0}) then { _a = _r select 0; };
        diag_log text format ["[EEM] missingModsOpen: %1 (Workshop %2): %3", _x select 0, _x select 1, _a];
        if (_a isEqualTo "ok") then { _opened pushBack (_x select 0); } else { _named pushBack (_x select 0); };
    } forEach (_plan select 0);
    if ((count _opened) > 0) then { [(["msg.modsOpened", (_opened joinString ", ")] call EEM_fnc_tr), 0] call EEM_fnc_menuSay; };
    if ((count _named) > 0) then { [(["msg.modsNoId", (_named joinString ", ")] call EEM_fnc_tr), 1] call EEM_fnc_menuSay; };
    diag_log text format ["[EEM] missingModsOpen: %1 parked object(s), pages opened for %2, named only %3", _sum select 0, _opened, _named];
    count _opened
