    // Switches Eden to the intent's terrain. Scheduled only (it waits); called on an empty
    // scenario only (fn_intentWorldPlan), so nothing unsaved is lost.
    //   [] call EEM_fnc_edenLeave  ->  true when a terrain change was started
    // Preferred path: File > New (do3DENAction "MissionNew") opens Display3DENNew (idd 316),
    // where fn_intentEdenPick picks the world. If 316 does not appear within 8 s, Eden is
    // closed and the main-menu watcher (fn_mainButton, EEM_worldSwitch) reopens it.
    // Not yet confirmed in the engine: that 316 opens without a save prompt.
    private _d = findDisplay 313;
    if (isNull _d) exitWith { diag_log "[EEM] edenLeave: Eden display not found, nothing to close"; false };
    // Whatever Eden comes back as (same terrain or not), the pending order leads: fn_resumePlan.
    uiNamespace setVariable ["EEM_switchAt", diag_tickTime];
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
    if (_ok) exitWith {
        diag_log "[EEM] edenLeave: scripted terrain change started, Eden stays open until the engine reloads it";
        // On the terrain Eden is already on, the engine only empties the scenario: no init event.
        // onMissionNew (config) covers it; this covers an engine that does not send it.
        ["missionNew"] spawn { uiSleep 6; _this call EEM_fnc_previewEnsure; };
        true
    };
    uiNamespace setVariable ["EEM_worldSwitch", true];
    diag_log "[EEM] edenLeave: closing the Eden display (closeDisplay 2) to return to the main menu";
    _d closeDisplay 2;
    true
