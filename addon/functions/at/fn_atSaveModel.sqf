    // Autotest cases AT240-AT245: the save model (owned folders in the profile, terrain provider,
    // terrain info, the join refusal naming the map mod, no client versions on a projects server,
    // panel actions for safety copies and the save state). Nothing is sent to a server; every
    // variable touched is put back.

    // AT240: owned folders survive in the profile, match the session, and stay at 64.
    // The profile is real and persistent: at240-none marks a key that was never set, so the
    // restore removes it instead of saving an empty map in the player's profile.
    private _ofWas = profileNamespace getVariable ["EEM_ownedFolders", "at240-none"];
    private _seqWas = profileNamespace getVariable ["EEM_ownedSeq", "at240-none"];
    private _sidWas = missionNamespace getVariable ["EEM_sessionId", ""];
    private _prjWas = missionNamespace getVariable ["EEM_project", createHashMap];
    profileNamespace setVariable ["EEM_ownedFolders", createHashMap];
    missionNamespace setVariable ["EEM_project", createHashMap];
    missionNamespace setVariable ["EEM_sessionId", "sess_at240"];
    private _m240 = ["mark", "At240Op", "Altis"] call EEM_fnc_folderOwn;
    private _is240 = ["is", "at240op", "altis"] call EEM_fnc_folderOwn;
    missionNamespace setVariable ["EEM_sessionId", "sess_other"];
    private _isOther = ["is", "At240Op", "Altis"] call EEM_fnc_folderOwn;
    missionNamespace setVariable ["EEM_sessionId", "sess_at240"];
    for "_i" from 1 to 70 do { ["mark", format ["at240_%1", _i], "Altis"] call EEM_fnc_folderOwn; };
    private _n240 = count (["list"] call EEM_fnc_folderOwn);
    private _first240 = ["is", "At240Op", "Altis"] call EEM_fnc_folderOwn;
    private _last240 = ["is", "at240_70", "Altis"] call EEM_fnc_folderOwn;
    missionNamespace setVariable ["EEM_sessionId", _sidWas];
    missionNamespace setVariable ["EEM_project", _prjWas];
    if (_ofWas isEqualTo "at240-none") then { profileNamespace setVariable ["EEM_ownedFolders", nil]; } else { profileNamespace setVariable ["EEM_ownedFolders", _ofWas]; };
    if (_seqWas isEqualTo "at240-none") then { profileNamespace setVariable ["EEM_ownedSeq", nil]; } else { profileNamespace setVariable ["EEM_ownedSeq", _seqWas]; };
    saveProfileNamespace;
    ["AT240.ownedFolders", (_m240 isEqualTo true) && {_is240 isEqualTo true} && {_isOther isEqualTo false} && {_n240 == 64} && {_first240 isEqualTo false} && {_last240 isEqualTo true}, format ["mark=%1 is=%2 otherSession=%3 kept=%4 oldestDropped=%5 newestKept=%6", _m240, _is240, _isOther, _n240, !_first240, _last240]] call EEM_fnc_atCheck;

    // AT241: the terrain's mod is the first required mod with classes 0, nothing else.
    private _tp1 = [[(createHashMapFromArray [["mod", "@MapMod"], ["classes", 0], ["workshopId", "123456"]]), (createHashMapFromArray [["mod", "rhs"], ["classes", 4]])]] call EEM_fnc_terrainProvider;
    private _tp2 = [[(createHashMapFromArray [["mod", "rhs"], ["classes", 4]])]] call EEM_fnc_terrainProvider;
    private _tp3 = [[]] call EEM_fnc_terrainProvider;
    ["AT241.terrainProvider", ((_tp1 getOrDefault ["mod", ""]) isEqualTo "@MapMod") && {(_tp1 getOrDefault ["workshopId", ""]) isEqualTo "123456"} && {(count _tp2) == 0} && {(count _tp3) == 0}, format ["listed=%1 content=%2 empty=%3", _tp1, _tp2, _tp3]] call EEM_fnc_atCheck;

    // AT242: the loaded terrain is installed and spelled as CfgWorlds spells it; an unknown one is not.
    private _ti1 = [toLower worldName] call EEM_fnc_terrainInfo;
    private _ti2 = ["NoSuchWorld_at242"] call EEM_fnc_terrainInfo;
    ["AT242.terrainInfo", ((_ti1 getOrDefault ["installed", false]) isEqualTo true) && {(_ti1 getOrDefault ["world", ""]) isEqualTo (configName (configFile >> "CfgWorlds" >> worldName))} && {(_ti2 getOrDefault ["installed", true]) isEqualTo false}, format ["here=%1 unknown=%2", _ti1, _ti2]] call EEM_fnc_atCheck;

    // AT243: a join on a terrain this PC lacks names the mod that brings it.
    private _wc = [(createHashMapFromArray [["world", "NoSuchWorld_at243"], ["requiredMods", [(createHashMapFromArray [["mod", "@MapMod"], ["classes", 0], ["workshopId", "123456"]])]]])] call EEM_fnc_worldCheck;
    private _wcMsg = _wc getOrDefault ["message", ""];
    ["AT243.worldNamesMapMod", ((_wc getOrDefault ["ok", true]) isEqualTo false) && {(_wc getOrDefault ["terrainMod", ""]) isEqualTo "@MapMod"} && {(_wcMsg find "@MapMod") >= 0}, format ["message=%1", _wcMsg]] call EEM_fnc_atCheck;

    // AT244: on a projects server the client asks for no periodic version. The tick also runs the
    // local-copy step: with EEM_joined false it saves and asks nothing, and its per-session state
    // (uiNamespace EEM_lc) is put back.
    private _svNs = [];
    { _svNs pushBack [_x, missionNamespace getVariable _x]; } forEach ["EEM_sessionId", "EEM_joined", "EEM_serverProjects"];
    private _minWas = profileNamespace getVariable ["EEM_autoSaveMin", 0];
    private _lcWas = uiNamespace getVariable ["EEM_lc", createHashMap];
    missionNamespace setVariable ["EEM_sessionId", "sess_at244"];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_serverProjects", true];
    profileNamespace setVariable ["EEM_autoSaveMin", 5];
    private _sid244 = call EEM_fnc_actSid;
    private _tick244 = "";
    if (_sid244 != "") then { _tick244 = [] call EEM_fnc_autoSaveTick; };
    profileNamespace setVariable ["EEM_autoSaveMin", _minWas];
    uiNamespace setVariable ["EEM_lc", _lcWas];
    { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _svNs;
    if (_sid244 == "") then {
        ["AT244.noClientVersions", false, "actSid gave no session for a set session id", "this build needs more than EEM_sessionId to count as in a session"] call EEM_fnc_atCheck;
    } else {
        ["AT244.noClientVersions", (_tick244 == "server-auto"), format ["tick=%1", _tick244]] call EEM_fnc_atCheck;
    };

    // AT245: the panel lists safety copies, refuses an unknown one, and reports the save state.
    private _sl = ["safety.list", createHashMap] call EEM_fnc_panelAct;
    private _sr = ["safety.restore", (createHashMapFromArray [["id", "nope_at245"]])] call EEM_fnc_panelAct;
    private _ss = ["save.state", createHashMap] call EEM_fnc_panelAct;
    private _ssd = _ss getOrDefault ["data", createHashMap];
    private _okSl = ((_sl getOrDefault ["ok", false]) isEqualTo true) && {((_sl getOrDefault ["data", createHashMap]) getOrDefault ["copies", 0]) isEqualType []};
    private _okSr = ((_sr getOrDefault ["ok", true]) isEqualTo false) && {(_sr getOrDefault ["error", ""]) isEqualTo "no-copy"};
    private _okSs = ((_ss getOrDefault ["ok", false]) isEqualTo true) && {_ssd isEqualType createHashMap} && {({_x in _ssd} count ["saveName", "owned", "safetyCount", "versions", "terrain", "project"]) == 6} && {(uiNamespace getVariable ["EEM_saveState", 0]) isEqualType createHashMap};
    ["AT245.savePanelActions", _okSl && _okSr && _okSs, format ["list=%1 restore=%2 state=%3", _sl getOrDefault ["ok", "?"], _sr getOrDefault ["error", "?"], keys _ssd]] call EEM_fnc_atCheck;
    true
