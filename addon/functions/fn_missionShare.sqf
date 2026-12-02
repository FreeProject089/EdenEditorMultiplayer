    // "Sync mission": make the mission open in this Eden the session's mission.
    //   [] call EEM_fnc_missionShare  ->  bool (true = mission.replace sent)
    // Called by the dock (fn_dockMissionShare) after a mission New / Load during a session, and
    // after Eden reopened on another terrain (fn_missionTerrainCheck). The server checks the role
    // (host/admin), keeps the current state as a 'pre-replace' snapshot (restorable), deletes the
    // old content for everyone else and, when worldName differs, moves the session to this
    // terrain and detaches the members on another one. Its answer, mission.replaced, makes this
    // client seed the mission as ordinary creates (fn_onMissionReplaced). Sync stays held until
    // then (fn_missionHold); no answer within 20 s shows the offer again (fn_syncWatch).
    if (!is3DEN) exitWith { diag_log "[EEM] missionShare: not in Eden, nothing sent"; false };
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    if (_sid == "") exitWith {
        diag_log "[EEM] missionShare: not in a session, nothing sent";
        [(["msg.missionShareNoSession"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        false
    };
    private _mods = call EEM_fnc_requiredMods;
    private _m = createHashMapFromArray [["v", 1], ["kind", "mission.replace"], ["sessionId", _sid], ["clientId", missionNamespace getVariable ["EEM_clientId", ""]], ["world", worldName], ["name", missionName], ["requiredMods", _mods], ["reqId", "mreplace"]];
    missionNamespace setVariable ["EEM_replaceWait", diag_tickTime];
    missionNamespace setVariable ["EEM_inbox", []];
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] missionShare: mission.replace sent (session %1, mission '%2', terrain %3, %4 required mod(s))", _sid, missionName, worldName, count _mods];
    [(["msg.missionShareSent", worldName] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    true
