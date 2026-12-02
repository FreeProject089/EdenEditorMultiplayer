    // Mission files: on an accepted session.state, note whether I am the host (whose folder
    // name becomes the session's mission name) and bind the folder.
    //   [msg] call EEM_fnc_mfileOnJoin  ->  bool
    params [["_m", createHashMap, [createHashMap]]];
    private _me = "";
    private _host = false;
    private _cl = [];
    _me = missionNamespace getVariable ["EEM_clientId", ""];
    _cl = _m getOrDefault ["clients", []];
    if (!(_cl isEqualType [])) then { _cl = []; };
    {
        if (_x isEqualType createHashMap) then {
            if (((_x getOrDefault ["clientId", ""]) isEqualTo _me) && {((_x getOrDefault ["role", ""]) isEqualTo "host")}) then { _host = true; };
        };
    } forEach _cl;
    missionNamespace setVariable ["EEM_mfHost", _host];
    // My role (an editor may start file sync under the session's name: fn_mfileBind), whether the
    // server runs inside the host's game (fn_hostGoneWatch), and the session's mods with their
    // Workshop ids (fn_missingModsOpen). A new session clears the "host gone" hint of the dock.
    private _role = "";
    private _you = _m getOrDefault ["you", createHashMap];
    if (_you isEqualType createHashMap) then { _role = _you getOrDefault ["role", ""]; };
    if (!(_role isEqualType "")) then { _role = ""; };
    if (_role == "") then {
        {
            if ((_x isEqualType createHashMap) && {((_x getOrDefault ["clientId", ""]) isEqualTo _me)}) then { _role = _x getOrDefault ["role", ""]; };
        } forEach _cl;
    };
    if (!(_role isEqualType "")) then { _role = ""; };
    missionNamespace setVariable ["EEM_myRole", _role];
    uiNamespace setVariable ["EEM_serverEmbedded", ((_m getOrDefault ["serverEmbedded", false]) isEqualTo true)];
    private _rm = _m getOrDefault ["requiredMods", []];
    private _set = _m getOrDefault ["settings", createHashMap];
    if ((!(_rm isEqualType []) || {(count _rm) == 0}) && {_set isEqualType createHashMap}) then { _rm = _set getOrDefault ["requiredMods", []]; };
    if (!(_rm isEqualType [])) then { _rm = []; };
    missionNamespace setVariable ["EEM_requiredMods", _rm];
    uiNamespace setVariable ["EEM_hostGone", ""];
    diag_log text format ["[EEM] mfileOnJoin: host=%1 role=%2 serverEmbedded=%3 requiredMods=%4", _host, _role, uiNamespace getVariable ["EEM_serverEmbedded", false], count _rm];
    [] call EEM_fnc_mfileBind
