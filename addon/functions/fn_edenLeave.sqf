    // Move Eden to the intent's terrain.
    //
    //   [] call EEM_fnc_edenLeave  ->  true when a terrain change was started
    //
    // Must run in a scheduled script (it waits). Called from fn_intentApply (spawned).
    //
    // 1. SCRIPTED (preferred). Display3DEN's menu strip item "MissionNew" has
    //    data = "MissionNew" and opensNewWindow = 1 (3den config.bin, Display3DEN >>
    //    Controls >> MenuStrip >> Items >> MissionNew). do3DENAction "MissionNew" is
    //    the File > New action; it opens Display3DENNew (idd 316: list idc 101,
    //    Continue idc 1, lbData = world class). We pick the intent's world there
    //    and press Continue, so Eden is NOT closed and the main-menu path is skipped.
    // 2. FALLBACK. If display 316 does not show within 8 s (a prompt in between, or
    //    the action did nothing), close Eden (closeDisplay 2) and let the main-menu
    //    watcher (fn_mainButton, EEM_worldSwitch) reopen it on the right world.
    // Only called on an EMPTY scenario (fn_intentWorldPlan), so nothing unsaved is lost.
    // The intent stays in uiNamespace (EEM_intent, EEM_intentPending).
    // UNVERIFIED in an engine run: that do3DENAction "MissionNew" opens display 316
    // without a save prompt on an empty scenario, and what Eden does after Continue.
    private _d = findDisplay 313;
    if (isNull _d) exitWith { diag_log "[EEM] edenLeave: Eden display not found, nothing to close"; false };
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    private _w = "";
    if (_i isEqualType createHashMap) then { _w = _i getOrDefault ["world", ""]; };
    private _nd = displayNull;
    private _t0 = diag_tickTime;
    private _ok = false;
    if (_w != "") then {
        diag_log text format ["[EEM] edenLeave: scripted: do3DENAction MissionNew for world %1", _w];
        do3DENAction "MissionNew";
        waitUntil { (!isNull (findDisplay 316)) || {(diag_tickTime - _t0) > 8} };
        _nd = findDisplay 316;
        if (isNull _nd) then {
            diag_log "[EEM] edenLeave: scripted: display 316 (new scenario) never appeared in 8 s, falling back to closeDisplay 2";
        };
        if (!isNull _nd) then {
            diag_log "[EEM] edenLeave: scripted: display 316 is up, choosing the world";
            _ok = [_nd, _w] call EEM_fnc_intentEdenPick;
            diag_log text format ["[EEM] edenLeave: scripted: pick+Continue returned %1", _ok];
        };
    };
    if (_ok) exitWith { diag_log "[EEM] edenLeave: scripted terrain change started, Eden stays open until the engine reloads it"; true };
    uiNamespace setVariable ["EEM_worldSwitch", true];
    diag_log "[EEM] edenLeave: closing the Eden display (closeDisplay 2) to return to the main menu";
    _d closeDisplay 2;
    true
