    // Everything the panel and the dock show about saving, in one map (docs/PROJECTS.md section 15).
    //   [] call EEM_fnc_saveState  ->  hashmap, also kept in uiNamespace EEM_saveState
    // Keys: mission, world, folder (what Eden has loaded); session; target, targetWorld (the folder
    // this PC keeps the session's mission in); owned (EEM may write it); saveName (where Save goes:
    // the target, or "<target>_eem" when the loaded folder of that name is not EEM's); lastSaveAt
    // (diag_tickTime, -1 never), lastSaveName; editAt (last change to the scene, -1 none since the
    // load); status ("never": no mission folder yet, "saved", "unsaved"); safetyCount, safetyLast (id); backups;
    // ownedFolders (records in the profile); serverProjects (the server keeps commits and
    // checkpoints); project (id, epoch, branch, branchHead, commits, or empty); versions ("server",
    // "client" every N minutes, "off"); terrain (fn_terrainInfo of the loaded world).
    private _s = createHashMap;
    _s set ["mission", missionName];
    _s set ["world", worldName];
    private _folder = "";
    if (missionName != "") then { _folder = missionName + "." + worldName; };
    _s set ["folder", _folder];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if !(_sid isEqualType "") then { _sid = ""; };
    _s set ["session", _sid];
    private _tg = call EEM_fnc_localCopyTarget;
    private _tn = _tg select 0;
    private _tw = _tg select 1;
    _s set ["target", _tn];
    _s set ["targetWorld", _tw];
    private _owned = false;
    if (_tn != "") then { _owned = [_tn, _tw] call EEM_fnc_localCopyOwned; };
    _s set ["owned", _owned];
    private _saveName = _tn;
    if ((_tn != "") && {missionName != ""} && {(toLower missionName) isEqualTo (toLower _tn)} && {!_owned}) then { _saveName = _tn + "_eem"; };
    if (_tn == "") then { _saveName = missionName; };
    _s set ["saveName", _saveName];
    private _lc = call EEM_fnc_localCopyState;
    _s set ["lastSaveAt", (_lc getOrDefault ["savedAt", -1])];
    _s set ["lastSaveName", (_lc getOrDefault ["savedName", ""])];
    private _la = _lc getOrDefault ["savedAt", -1];
    private _ed = uiNamespace getVariable ["EEM_editAt", -1];
    if (!(_ed isEqualType 0)) then { _ed = -1; };
    _s set ["editAt", _ed];
    private _stt = "unsaved";
    if ((_la >= 0) && {_ed <= _la}) then { _stt = "saved"; };
    if ((_la < 0) && {_ed < 0}) then { _stt = "saved"; };
    if (missionName == "") then { _stt = "never"; };
    _s set ["status", _stt];
    private _copies = profileNamespace getVariable ["EEM_safetyCopies", []];
    if !(_copies isEqualType []) then { _copies = []; };
    _s set ["safetyCount", count _copies];
    private _sl = uiNamespace getVariable ["EEM_safetyLast", []];
    private _slId = "";
    if ((_sl isEqualType []) && {(count _sl) > 0}) then { _slId = _sl select 0; };
    _s set ["safetyLast", _slId];
    private _bk = profileNamespace getVariable ["EEM_backups", []];
    if !(_bk isEqualType []) then { _bk = []; };
    _s set ["backups", count _bk];
    _s set ["ownedFolders", count (["list"] call EEM_fnc_folderOwn)];
    private _sp = (missionNamespace getVariable ["EEM_serverProjects", false]) isEqualTo true;
    _s set ["serverProjects", _sp];
    private _prj = missionNamespace getVariable ["EEM_project", createHashMap];
    if !(_prj isEqualType createHashMap) then { _prj = createHashMap; };
    private _pv = createHashMap;
    { _pv set [_x, (_prj getOrDefault [_x, ""])]; } forEach ["id", "epoch", "branch", "branchHead", "commits"];
    if ((count _prj) == 0) then { _pv = createHashMap; };
    _s set ["project", _pv];
    private _min = profileNamespace getVariable ["EEM_autoSaveMin", 0];
    if !(_min isEqualType 0) then { _min = 0; };
    private _ver = "off";
    if (_min > 0) then { _ver = "client"; };
    if (_sp) then { _ver = "server"; };
    _s set ["versions", _ver];
    _s set ["terrain", ([worldName] call EEM_fnc_terrainInfo)];
    uiNamespace setVariable ["EEM_saveState", _s];
    _s
