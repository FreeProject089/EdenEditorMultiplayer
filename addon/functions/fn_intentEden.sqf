    // Opens Eden from the main menu for a pending launch intent (the launcher's -world/-editor can
    // be ignored after a first-run Welcome screen, and "Open Eden at start" has no terrain).
    // Scheduled: [] spawn EEM_fnc_intentEden.
    // Presses Editor (idc 142), then on the game's terrain selection:
    //   route "terrain"  picks the intent's terrain and presses Continue (fn_intentEdenPick);
    //   route "choose"   leaves the selection to the person and waits (fn_edenStartRoute).
    // Steps come from EEM_fnc_intentEdenNext. A terrain is never forced: when the intent's terrain
    // is not in the list, the person chooses. When the Editor cannot be driven, a "choose" start
    // leaves the person on the main menu with the EEM screen open; a "terrain" start shows a retry
    // hint (EEM_edenHint). Every step is logged.
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) exitWith { diag_log "[EEM] intentEden: no intent map"; };
    if (!(uiNamespace getVariable ["EEM_intentPending", false])) exitWith { diag_log "[EEM] intentEden: nothing pending"; };
    if ((_i getOrDefault ["autoEden", false]) isEqualTo false) exitWith { diag_log "[EEM] intentEden: autoEden is off (the default), staying on the main menu"; };
    if (uiNamespace getVariable ["EEM_intentEdenRunning", false]) exitWith { diag_log "[EEM] intentEden: already running"; };
    uiNamespace setVariable ["EEM_intentEdenRunning", true];
    uiNamespace setVariable ["EEM_edenHint", ""];
    private _mode = [_i] call EEM_fnc_edenStartRoute;
    private _w = _i getOrDefault ["world", ""];
    if (!(_w isEqualType "")) then { _w = ""; };
    private _worldOk = false;
    private _wr = [false, "no terrain named"];
    if (_mode == "terrain") then {
        _wr = [_w] call EEM_fnc_intentWorld;
        _worldOk = _wr select 0;
    };
    private _hintW = _w;
    if (_w == "") then { _hintW = "your world"; };
    private _step = "wait";
    private _tries = 1;
    private _t0 = diag_tickTime;
    private _tStep = diag_tickTime;
    private _seen = [];
    private _hit = controlNull;
    private _isl = displayNull;
    private _next = "wait";
    private _msg = "";
    private _route = "";
    private _lb = controlNull;
    private _ti = controlNull;
    private _ok = controlNull;
    private _route2 = "";
    private _wCnt = 0;
    private _picked = false;
    private _tc = 0;
    diag_log text format ["[EEM] intentEden: step wait (attempt 1) mode=%1 world=%2 worldOk=%3 reason=%4", _mode, _w, _worldOk, _wr select 1];
    if ((_mode == "terrain") && {!_worldOk}) then {
        // The intent named a terrain this game cannot open: the person chooses on the same screen.
        _mode = "choose";
        diag_log text format ["[EEM] intentEden: terrain %1 refused (%2); the Editor is still opened and the person chooses", _w, _wr select 1];
    };
    while { (_step != "done") && {_step != "giveup"} && {_step != "cancel"} && {(diag_tickTime - _t0) < 90} } do {
        _hit = controlNull;
        _isl = displayNull;
        private _m = findDisplay 0;
        private _eden = !(isNull (findDisplay 313));
        // The first-launch Welcome display (idd 999999) eats clicks; wait for it without
        // spending attempts (at most 60 s).
        if ((!isNull (findDisplay 999999)) && {_wCnt < 40}) then {
            _wCnt = _wCnt + 1;
            _t0 = diag_tickTime;
            _tStep = diag_tickTime;
            _m = displayNull;
            if (_wCnt == 1) then { diag_log "[EEM] intentEden: Welcome display is up, waiting for it to close"; };
        };
        if ((!_eden) && {!isNull _m}) then {
            // Editor is idc 142 in RscDisplayMain (BI's own spotlight activates it the same way);
            // the text scan is a fallback.
            _hit = _m displayCtrl 142;
            if (!isNull _hit) then {
                if (_route != "idc142") then { _route = "idc142"; diag_log "[EEM] intentEden: route: Editor found by idc 142 (RscDisplayMain config)"; };
            };
            if (isNull _hit) then {
                // DITEUR catches the French label, whose accented first letter toUpper may not match.
                {
                    private _t = toUpper (ctrlText _x);
                    if ((count _t) > 0) then { _seen pushBackUnique _t; };
                    if ((_t find "EDITOR") == 0) then { if (isNull _hit) then { _hit = _x; }; };
                    if ((_t find "DITEUR") >= 0) then { if (isNull _hit) then { _hit = _x; }; };
                } forEach (allControls _m);
                if (!isNull _hit) then {
                    if (_route != "text") then { _route = "text"; diag_log "[EEM] intentEden: route: idc 142 absent, Editor found by TEXT (fallback)"; };
                };
            };
            _isl = [_m] call EEM_fnc_intentEdenIsland;
            if ((!isNull _isl) && {_route2 == ""}) then { _route2 = "found"; diag_log "[EEM] intentEden: route: the terrain selection display is open"; };
        };
        _next = [_step, _eden, !isNull _hit, !isNull _isl, diag_tickTime - _tStep, _tries] call EEM_fnc_intentEdenNext;
        if (_next != _step) then {
            diag_log text format ["[EEM] intentEden: step %1 -> %2 (attempt %3, texts seen: %4)", _step, _next, _tries, _seen];
        };
        if (_next == "retry") then {
            _tries = _tries + 1;
            _next = "wait";
            _tStep = diag_tickTime;
            diag_log text format ["[EEM] intentEden: step wait (attempt %1)", _tries];
        };
        if ((_next == "pressEditor") && {!isNull _hit}) then {
            diag_log text format ["[EEM] intentEden: step pressEditor: activating (text=%1)", ctrlText _hit];
            ctrlActivate _hit;
            _tStep = diag_tickTime;
        };
        if (_next == "pickWorld") then {
            _picked = false;
            if ((_mode == "terrain") && {!isNil "EEM_fnc_intentEdenPick"}) then {
                diag_log text format ["[EEM] intentEden: step pickWorld: choosing %1", _w];
                _picked = [_isl, _w] call EEM_fnc_intentEdenPick;
                if (!_picked) then {
                    _mode = "choose";
                    diag_log text format ["[EEM] intentEden: step pickWorld: %1 could not be selected, the person chooses", _w];
                };
            };
            if (_mode == "choose") then {
                // The person picks the terrain and presses Continue. No deadline while the screen
                // is up: they may take their time.
                diag_log "[EEM] intentEden: step chooseWorld: terrain selection open, waiting for the person (no terrain forced)";
                _tc = diag_tickTime;
                waitUntil {
                    uiSleep 0.5;
                    (!isNull (findDisplay 313)) || {isNull ([findDisplay 0] call EEM_fnc_intentEdenIsland)}
                };
                if (!isNull (findDisplay 313)) then {
                    diag_log text format ["[EEM] intentEden: step chooseWorld: Eden opened on %1 after %2 s", worldName, round (diag_tickTime - _tc)];
                    _next = "done";
                } else {
                    // Back to the main menu (the person pressed Back) or still loading the terrain.
                    uiSleep 3;
                    if (!isNull (findDisplay 313)) then {
                        diag_log text format ["[EEM] intentEden: step chooseWorld: Eden opened on %1", worldName];
                        _next = "done";
                    } else {
                        diag_log "[EEM] intentEden: step chooseWorld: the terrain selection was closed without opening Eden; staying on the main menu";
                        _next = "cancel";
                    };
                };
            } else {
                _tStep = diag_tickTime;
                _next = "pressEditor";
            };
        };
        _step = _next;
        if ((_step != "done") && {_step != "giveup"} && {_step != "cancel"}) then { uiSleep 1.5; };
    };
    if (_step == "cancel") then {
        // The person left the selection: the intent is spent, nothing is reopened behind their back.
        uiNamespace setVariable ["EEM_intentPending", false];
        diag_log "[EEM] intentEden: cancelled by the person, intent cleared";
    };
    if ((_step != "cancel") && {isNull (findDisplay 313)}) then {
        if (_mode == "choose") then {
            uiNamespace setVariable ["EEM_intentPending", false];
            diag_log text format ["[EEM] intentEden: GIVE UP after %1 attempt(s), step=%2; the Editor could not be driven, the EEM screen opens on the main menu instead", _tries, _step];
            if (!isNil "EEM_fnc_mainOpen") then { [] call EEM_fnc_mainOpen; };
        } else {
            _msg = format ["Click Editor, choose %1, then Continue (automatic attempt failed).", _hintW];
            if ((uiNamespace getVariable ["EEM_edenHint", ""]) == "") then { uiNamespace setVariable ["EEM_edenHint", _msg]; };
            diag_log text format ["[EEM] intentEden: GIVE UP after %1 attempt(s), step=%2; hint shown on the main menu; intent stays pending", _tries, _step];
        };
    };
    if (!isNull (findDisplay 313)) then { diag_log "[EEM] intentEden: step done: Eden is open"; };
    uiNamespace setVariable ["EEM_intentEdenRunning", false];
    true
