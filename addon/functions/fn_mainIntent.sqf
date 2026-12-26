    // Main-menu EEM screen: turn a choice into a launch intent and open Eden with it.
    //   [role, world, sessionId, code, password, serverUrl] call EEM_fnc_mainIntent -> true when started
    // role is "host", "join" or "solo". From here on it is the launcher's path: fn_intentEden opens
    // Eden on the terrain, then init3DEN -> fn_intentApply hosts or joins.
    params [["_role", "solo", [""]], ["_world", "", [""]], ["_sid", "", [""]], ["_code", "", [""]], ["_pw", "", [""]], ["_url", "", [""]]];
    private _msg = "";
    if (_world == "") exitWith {
        ["main.pickWorld"] call EEM_fnc_mainNote;
        diag_log text format ["[EEM] mainIntent: %1 refused, no terrain chosen", _role];
        false
    };
    private _inst = [_world] call EEM_fnc_intentWorld;
    if (!((_inst select 0) isEqualTo true)) exitWith {
        ["intent.worldMissing", _world] call EEM_fnc_mainNote;
        diag_log text format ["[EEM] mainIntent: %1 refused, terrain %2 is not installed", _role, _world];
        false
    };
    if (_url == "") then { _url = missionNamespace getVariable ["EEM_menuUrl", ""]; };
    if (_role != "join") then { profileNamespace setVariable ["EEM_edenStartWorld", _world]; };
    // Public or private: the choice of the Eden panel's Host card, kept in the profile.
    private _vis = profileNamespace getVariable ["EEM_hostVisibility", "public"];
    if (!(_vis isEqualTo "private")) then { _vis = "public"; };
    private _i = createHashMapFromArray [["role", _role], ["world", _world], ["autoEden", true], ["title", ""], ["visibility", _vis], ["maxPlayers", 8], ["password", _pw]];
    if (_sid != "") then { _i set ["sessionId", _sid]; };
    if (_code != "") then { _i set ["code", _code]; };
    _url = [_url] call EEM_fnc_urlNormal;
    if ((_url isEqualType "") && {[_url] call EEM_fnc_urlValid}) then { _i set ["serverUrl", _url]; };
    // EEM_intentRead stops init3DEN from reading the (already consumed) file over this intent.
    uiNamespace setVariable ["EEM_intentRead", true];
    uiNamespace setVariable ["EEM_intent", _i];
    uiNamespace setVariable ["EEM_intentPending", true];
    uiNamespace setVariable ["EEM_intentStage", ""];
    uiNamespace setVariable ["EEM_lwEdenAt", -1];
    uiNamespace setVariable ["EEM_worldSwitchTries", 0];
    uiNamespace setVariable ["EEM_edenHint", ""];
    diag_log text format ["[EEM] mainIntent: role=%1 world=%2 session=%3 code=%4 password=%5 server=%6", _role, _world, _sid, _code != "", _pw != "", _i getOrDefault ["serverUrl", "(default)"]];
    _msg = getText (configFile >> "CfgWorlds" >> _world >> "description");
    if (_msg == "") then { _msg = _world; };
    ["main.opening", _msg] call EEM_fnc_mainNote;
    private _d = uiNamespace getVariable ["EEM_mmDisplay", displayNull];
    if (!isNull _d) then { _d closeDisplay 2; };
    [] spawn EEM_fnc_intentEden;
    true
