    // Follow the session to its terrain: reopen Eden there and join (answer "Switch" to the
    // terrain warning, or automatic 8 s after a mission.replaced that moved the session).
    //   [warnMap] call EEM_fnc_worldFollow  ->  bool (true = the switch started)
    // The scene left behind is the old session mission, kept by the server as the
    // 'pre-replace' snapshot (or in its trash after an import), and fn_worldSwitch keeps a safety
    // copy of it, so no two-press confirmation is asked (force).
    params [["_w", createHashMap, [createHashMap]]];
    missionNamespace setVariable ["EEM_worldFollowAt", -1];
    private _world = _w getOrDefault ["world", ""];
    if (!(_world isEqualType "")) then { _world = ""; };
    if (_world == "") then { _world = missionNamespace getVariable ["EEM_detachedWorld", ""]; };
    if (_world == "") exitWith { diag_log "[EEM] worldFollow: the session terrain is unknown, nothing done"; false };
    missionNamespace setVariable ["EEM_detached", true];
    missionNamespace setVariable ["EEM_detachedWorld", _world];
    diag_log text format ["[EEM] worldFollow: reopening Eden on %1 to follow the session", _world];
    [true] call EEM_fnc_worldSwitch
