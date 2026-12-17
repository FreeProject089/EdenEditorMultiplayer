    // Whether this session may overwrite the loaded mission folder with a plain MissionSave.
    //   [name, world] call EEM_fnc_localCopyOwned  ->  bool
    // Yes for the host (the session is made from its loaded mission) and for a folder saved by
    // Save As during this session (fn_localCopySaved records it in uiNamespace EEM_lcOwned,
    // key "name.world" -> sessionId, and in the profile through fn_folderOwn, which survives a
    // restart and also matches by project id). A folder that merely has the session's name is not ours.
    params [["_n", "", [""]], ["_w", "", [""]]];
    if (_n == "") exitWith { false };
    // The saved mission the launcher opened (intent field mission): the player's, never overwritten.
    if ((toLower (_n + "." + _w)) isEqualTo (uiNamespace getVariable ["EEM_intentMissionKey", "-"])) exitWith { false };
    if ((missionNamespace getVariable ["EEM_mfHost", false]) isEqualTo true) exitWith { true };
    private _own = uiNamespace getVariable ["EEM_lcOwned", createHashMap];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    ((_sid != "") && {(_own getOrDefault [toLower (_n + "." + _w), ""]) isEqualTo _sid}) || {["is", _n, _w] call EEM_fnc_folderOwn}
