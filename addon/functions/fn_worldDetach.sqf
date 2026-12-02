    // Stay on this terrain, detached (answer "Stay here" to the terrain warning).
    //   [warnMap] call EEM_fnc_worldDetach  ->  true
    // The server already detached this member when the session moved: presence and lobby
    // only, no ops either way. This cancels the automatic follow of fn_syncWatch.
    params [["_w", createHashMap, [createHashMap]]];
    missionNamespace setVariable ["EEM_worldFollowAt", -1];
    private _world = _w getOrDefault ["world", (missionNamespace getVariable ["EEM_detachedWorld", ""])];
    diag_log text format ["[EEM] worldDetach: staying on %1, detached from the session on %2", worldName, _world];
    [(["msg.worldStayDetached", _world] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    true
