    // mission.replaced from the server: a host/admin made another mission the session's mission.
    //   [message] call EEM_fnc_onMissionReplaced  ->  bool
    // Requester: the server deleted the old content for the others and kept it as a
    // 'pre-replace' snapshot; this client now seeds its mission (creates, links, attributes)
    // from the head revision. Others on the same terrain: the deletes and then the creates
    // arrive as ordinary ops, nothing to do. Others on another terrain: the server detached
    // them before any op went out; with the terrain installed Eden follows after 8 s unless the
    // player answers (fn_syncWatch, fn_worldFollow), without it the player is warned and stays
    // detached (fn_dockWorldWarn: Switch / Stay here, Leave in the dock).
    // reason "import" (0.7.1): a session file replaced the content and moved the session to the file's
    // terrain (movedTo). Nobody is moved: whoever was on main is asked, someone in a branch keeps
    // working and gets a note, and both follow with Switch when they want.
    params [["_m", createHashMap, [createHashMap]]];
    // No local mission.sqm while the deletes and the new content are still arriving (fn_localCopyRun).
    uiNamespace setVariable ["EEM_lcGraceUntil", diag_tickTime + 30];
    private _by = _m getOrDefault ["by", ""];
    private _me = missionNamespace getVariable ["EEM_clientId", ""];
    private _w = _m getOrDefault ["world", ""];
    if (!(_w isEqualType "")) then { _w = ""; };
    private _head = _m getOrDefault ["head", 0];
    if (!(_head isEqualType 0)) then { _head = 0; };
    private _byName = _m getOrDefault ["byName", "?"];
    private _nm = _m getOrDefault ["name", ""];
    if (!(_nm isEqualType "")) then { _nm = ""; };
    diag_log text format ["[EEM] mission.replaced by %1 (%2): mission '%3' terrain %4 head=%5 deleted=%6 snapshot=%7 worldChanged=%8", _byName, _by, _nm, _w, _head, _m getOrDefault ["deleted", 0], _m getOrDefault ["snapshotId", ""], _m getOrDefault ["worldChanged", false]];
    private _to = _m getOrDefault ["movedTo", ""];
    if (((_m getOrDefault ["reason", ""]) isEqualTo "import") && {_to isEqualType ""} && {_to != ""}) exitWith {
        private _who = [_byName, 48] call EEM_fnc_netText;
        private _hasT = ([_to] call EEM_fnc_intentWorld) select 0;
        private _asked = (_m getOrDefault ["worldChanged", false]) isEqualTo true;
        private _br = [_m getOrDefault ["branch", "main"], 40] call EEM_fnc_netText;
        private _kept = _m getOrDefault ["branchKept", ""];
        private _say = "";
        missionNamespace setVariable ["EEM_detached", true];
        missionNamespace setVariable ["EEM_detachedWorld", _to];
        missionNamespace setVariable ["EEM_inbox", []];
        // Never on its own: no 8 s follow here.
        missionNamespace setVariable ["EEM_worldFollowAt", -1];
        missionNamespace setVariable ["EEM_worldNote", ""];
        if (_asked) then {
            if (_hasT isEqualTo true) then {
                _say = ["msg.importMoved", _who, _to] call EEM_fnc_tr;
            } else {
                private _rmi = _m getOrDefault ["requiredMods", []];
                if (!(_rmi isEqualType [])) then { _rmi = []; };
                private _tmi = ([_rmi] call EEM_fnc_terrainProvider) getOrDefault ["mod", ""];
                _say = ["msg.worldMissing", _who, _to] call EEM_fnc_tr;
                if (_tmi != "") then { _say = ["msg.worldMissingMod", _who, _to, _tmi] call EEM_fnc_tr; };
            };
        } else {
            _say = ["msg.importMovedAway", _who, _to] call EEM_fnc_tr;
            if (_kept isEqualTo true) then { _say = ["msg.importMovedBranch", _who, _to, _br] call EEM_fnc_tr; };
            if (_kept isEqualTo false) then { _say = ["msg.importMovedBranchGone", _who, _to, _br] call EEM_fnc_tr; };
        };
        diag_log text format ["[EEM] mission.replaced: a session file moved the session to %1 (installed here=%2, asked=%3, branch %4 kept=%5); this Eden stays on %6, detached", _to, _hasT, _asked, _br, _kept, worldName];
        if (_asked && {_hasT isEqualTo true}) then {
            ["show", createHashMapFromArray [["world", _to], ["mods", []], ["message", _say], ["have", true], ["by", _who], ["terrainMod", ""], ["terrainWorkshopId", ""]]] call EEM_fnc_dockWorldWarn;
        } else {
            // A note, not a question: the panel keeps Switch at hand (EEM_detached).
            missionNamespace setVariable ["EEM_worldNote", _say];
        };
        [_say, 1] call EEM_fnc_menuSay;
        true
    };
    if (_by isEqualTo _me) exitWith {
        missionNamespace setVariable ["EEM_replaceWait", -1];
        missionNamespace setVariable ["EEM_missionChanged", ""];
        missionNamespace setVariable ["EEM_detached", false];
        missionNamespace setVariable ["EEM_detachedWorld", ""];
        missionNamespace setVariable ["EEM_joined", true];
        missionNamespace setVariable ["EEM_inbox", []];
        missionNamespace setVariable ["EEM_lastApplied", _head];
        missionNamespace setVariable ["EEM_lastVerifyRev", _head];
        missionNamespace setVariable ["EEM_baselineFor", missionNamespace getVariable ["EEM_sessionId", ""]];
        missionNamespace setVariable ["EEM_seedPending", true];
        missionNamespace setVariable ["EEM_rebaselinePending", true];
        missionNamespace setVariable ["EEM_syncVerifyAt", diag_tickTime];
        diag_log text format ["[EEM] mission.replaced: this mission is the session's now, seeding from rev %1", _head];
        [(["msg.missionReplacedMine"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        true
    };
    if ((_w == "") || {((toLower _w) == (toLower worldName))}) exitWith {
        [(["msg.missionReplaced", _byName, _nm] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        true
    };
    // Another terrain: detached on the server already.
    missionNamespace setVariable ["EEM_detached", true];
    missionNamespace setVariable ["EEM_detachedWorld", _w];
    missionNamespace setVariable ["EEM_inbox", []];
    private _names = [];
    {
        if (_x isEqualType createHashMap) then {
            private _mn = _x getOrDefault ["name", (_x getOrDefault ["mod", ""])];
            if ((_mn isEqualType "") && {_mn != ""}) then { _names pushBack _mn; };
        };
    } forEach (_m getOrDefault ["requiredMods", []]);
    private _inst = [_w] call EEM_fnc_intentWorld;
    private _have = (_inst select 0) isEqualTo true;
    private _txt = "";
    if (_have) then { _txt = ["msg.worldMoved", _byName, _w] call EEM_fnc_tr; } else { _txt = ["msg.worldMissing", _byName, _w] call EEM_fnc_tr; };
    private _rm = _m getOrDefault ["requiredMods", []];
    if !(_rm isEqualType []) then { _rm = []; };
    private _tp = [_rm] call EEM_fnc_terrainProvider;
    private _tpMod = _tp getOrDefault ["mod", ""];
    if ((!_have) && {_tpMod != ""}) then { _txt = ["msg.worldMissingMod", _byName, _w, _tpMod] call EEM_fnc_tr; };
    private _info = createHashMapFromArray [["world", _w], ["mods", _names], ["message", _txt], ["have", _have], ["by", _byName], ["terrainMod", _tpMod], ["terrainWorkshopId", (_tp getOrDefault ["workshopId", ""])]];
    missionNamespace setVariable ["EEM_worldFollowAuto", _info];
    if (_have) then { missionNamespace setVariable ["EEM_worldFollowAt", diag_tickTime + 8]; };
    diag_log text format ["[EEM] mission.replaced: the session moved to %1 (installed here=%2, mods %3); this Eden on %4 is detached", _w, _have, _names, worldName];
    ["show", _info] call EEM_fnc_dockWorldWarn;
    [_txt, 1] call EEM_fnc_menuSay;
    true
