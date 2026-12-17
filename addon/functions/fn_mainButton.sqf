    // Main-menu watcher: keeps an EEM button on display 0, handles the first-launch Welcome
    // screen and the launch intent. Spawned from preStart/preInit; scheduled, never returns.
    // A script rather than a config patch of RscDisplayMain: a wrong base class there would
    // break the whole mod at load, a failing script only loses the button.
    // The uiNamespace heartbeat lets preInit respawn it only if the engine killed it.
    if (!hasInterface) exitWith {
        diag_log "[EEM] mainButton: no interface, nothing to decorate";
    };
    // Read once per process, as early as possible: the extension deletes the intent file on read.
    diag_log text format ["[EEM] main: hook ready (profile=%1, scheduled thread is running)", profileName];
    private _intent = [] call EEM_fnc_intentRead;
    diag_log text format ["[EEM] main: intent read, pending=%1 keys=%2", uiNamespace getVariable ["EEM_intentPending", false], count _intent];
    // The intent may carry the app's language setting ("lang"): resolve before any EEM text shows.
    [] call EEM_fnc_langResolve;
    if (uiNamespace getVariable ["EEM_intentPending", false]) then {
        [] spawn EEM_fnc_intentEden;
    };
    // Controls draw in creation order, and the main menu keeps adding its own (spotlight tiles,
    // news, rebuilt buttons) that would cover ours. So the buttons are re-created whenever the
    // display's control count changes, at most every 2 s, to stay on top.
    private _last = displayNull;
    private _btn = controlNull;
    private _cnt = -1;
    private _lastMade = -100;
    private _nullLogged = false;
    private _btn2 = controlNull;
    private _btn3 = controlNull;
    private _btn4 = controlNull;
    private _pic = controlNull;
    private _picH = 0.03;
    private _picW = 0.03;
    private _hintShown = "";
    private _uh = 0.04;
    private _btnH = 0.04;
    private _hintY = 0.9;
    private _lastWait = -100;
    private _wd = displayNull;
    private _wSeen = -1;
    private _wTries = 0;
    private _wAct = -100;
    private _wPlan = "none";
    private _wBtn = controlNull;
    private _wClosed = false;
    private _i0 = createHashMap;
    private _uw = 0.04;
    private _gw = 0.3;
    private _gh = 0.12;
    private _rects = [];
    private _rc = controlNull;
    private _top = 0;
    private _place = [];
    private _gx = 0;
    private _gy = 0;
    private _langShown = "";
    private _pollAt = diag_tickTime;
    private _pr = [];
    private _praw = "";
    private _pout = createHashMap;
    private _mmd = displayNull;
    while { true } do {
        uiNamespace setVariable ["EEM_mainBeat", diag_tickTime];
        [] call EEM_fnc_edenStartApply;
        // Log the waiting state every 5 s so an idle hook is never silent in the RPT.
        if ((diag_tickTime - _lastWait) > 5) then {
            _lastWait = diag_tickTime;
            diag_log text format ["[EEM] mainButton: waiting display0=%1 eden=%2 welcome=%3 pending=%4 running=%5", !isNull (findDisplay 0), !isNull (findDisplay 313), !isNull (findDisplay 999999), uiNamespace getVariable ["EEM_intentPending", false], uiNamespace getVariable ["EEM_intentEdenRunning", false]];
        };
        // First-launch Welcome display (idd 999999): closed only for a pending autoEden intent
        // (see fn_welcomePlan).
        _wd = findDisplay 999999;
        if (isNull _wd) then {
            if (_wSeen >= 0) then {
                diag_log "[EEM] welcome: display is gone";
                _wSeen = -1;
                _wClosed = true;
            };
        };
        if (!isNull _wd) then {
            if (_wSeen < 0) then {
                _wSeen = diag_tickTime;
                diag_log text format ["[EEM] welcome: RscDisplayWelcome is up on the main menu (pending=%1)", uiNamespace getVariable ["EEM_intentPending", false]];
            };
            _i0 = uiNamespace getVariable ["EEM_intent", createHashMap];
            _wPlan = [uiNamespace getVariable ["EEM_intentPending", false], _i0 getOrDefault ["autoEden", false], true, diag_tickTime - _wSeen, _wTries, diag_tickTime - _wAct] call EEM_fnc_welcomePlan;
            if (_wPlan == "close") then {
                _wTries = _wTries + 1;
                _wAct = diag_tickTime;
                _wBtn = _wd displayCtrl 1;
                diag_log text format ["[EEM] welcome: closing it for the launch intent, try %1, Continue idc 1 found=%2 enabled=%3", _wTries, !isNull _wBtn, ctrlEnabled _wBtn];
                if ((_wTries < 3) && {!isNull _wBtn}) then { ctrlActivate _wBtn; };
                if ((_wTries >= 3) || {isNull _wBtn}) then { _wd closeDisplay 1; };
            };
            if (_wPlan == "giveup") then {
                if ((diag_tickTime - _wAct) < 6) then { diag_log "[EEM] welcome: GIVE UP, could not close it; the person has to press Continue"; };
            };
        };
        if (_wClosed && {isNull _wd}) then {
            _wClosed = false;
            if ((uiNamespace getVariable ["EEM_intentPending", false]) && {!(uiNamespace getVariable ["EEM_intentEdenRunning", false])} && {isNull (findDisplay 313)}) then {
                diag_log "[EEM] welcome: closed, starting intentEden (Editor -> world -> Continue)";
                [] spawn EEM_fnc_intentEden;
            };
        };
        // An order the app writes while Arma sits on the main menu (Join from the app's Sessions
        // tab on a game already running): fn_intentPoll only runs in Eden, where the order would
        // wait and expire. Read here every 5 s while on the main menu while no Eden opening is
        // in progress (a newer order replaces one that failed and left its retry hint), and opened on the order's terrain exactly like an order read at start.
        if ((diag_tickTime - _pollAt) >= 5) then {
            _pollAt = diag_tickTime;
            // Out of Eden there is no session: what this game wrote into hosting.json is cleared
            // (the Eden pump that keeps it current stops with Eden).
            if ((isNull (findDisplay 313)) && {!isNull (findDisplay 0)}) then { ["clear", "back on the main menu"] call EEM_fnc_hostingState; };
            if ((isNull (findDisplay 313)) && {!isNull (findDisplay 0)} && {isNull (findDisplay 999999)} && {!(uiNamespace getVariable ["EEM_intentEdenRunning", false])} && {!(uiNamespace getVariable ["EEM_worldSwitch", false])}) then {
                _pr = "EEM" callExtension ["intent", [profileName]];
                _praw = "";
                if ((_pr isEqualType []) && {(count _pr) > 0}) then { _praw = _pr select 0; };
                if (!(_praw isEqualType "")) then { _praw = ""; };
                if (_praw != "") then {
                    _pout = [_praw] call EEM_fnc_intentParse;
                    if ((count _pout) == 0) then { diag_log "[EEM] main: a launch order arrived on the main menu but was refused (see intentParse above)"; };
                    if ((count _pout) > 0) then {
                        uiNamespace setVariable ["EEM_intentRead", true];
                        uiNamespace setVariable ["EEM_intent", _pout];
                        ["take", _pout] call EEM_fnc_intentSeat;
                        uiNamespace setVariable ["EEM_intentPending", true];
                        uiNamespace setVariable ["EEM_intentStage", ""];
                        uiNamespace setVariable ["EEM_lwEdenAt", -1];
                        uiNamespace setVariable ["EEM_worldSwitchTries", 0];
                        uiNamespace setVariable ["EEM_edenHint", ""];
                        [] call EEM_fnc_langResolve;
                        diag_log text format ["[EEM] main: a launch order arrived on the main menu (role=%1 world=%2), opening Eden on it", _pout getOrDefault ["role", "?"], _pout getOrDefault ["world", "?"]];
                        _mmd = uiNamespace getVariable ["EEM_mmDisplay", displayNull];
                        if (!isNull _mmd) then { _mmd closeDisplay 2; };
                        [] spawn EEM_fnc_intentEden;
                    };
                };
            };
        };
        if (isNull (findDisplay 313)) then {
            private _m = findDisplay 0;
            if (isNull _m) then {
                if (!_nullLogged) then {
                    _nullLogged = true;
                    diag_log "[EEM] mainButton: findDisplay 0 is null (no main menu yet)";
                };
            };
            if (!isNull _m) then {
                if (uiNamespace getVariable ["EEM_worldSwitch", false]) then {
                    uiNamespace setVariable ["EEM_worldSwitch", false];
                    diag_log "[EEM] mainButton: back on the main menu after a world switch, reopening Eden on the intent's world";
                    [] spawn EEM_fnc_intentEden;
                };
                private _now = count (allControls _m);
                private _need = false;
                if (!(_m isEqualTo _last)) then { _need = true; };
                if ((_now != _cnt) && {(diag_tickTime - _lastMade) > 2}) then { _need = true; };
                private _hint = uiNamespace getVariable ["EEM_edenHint", ""];
                if (!(_hint isEqualTo _hintShown)) then { _need = true; };
                // A language picked on the EEM screen re-labels the group (the app label has the logo gap).
                if (!((missionNamespace getVariable ["EEM_lang", "en"]) isEqualTo _langShown)) then { _need = true; };
                if (_need) then {
                    if (!isNull _btn) then { ctrlDelete _btn; };
                    if (!isNull _btn2) then { ctrlDelete _btn2; };
                    if (!isNull _pic) then { ctrlDelete _pic; };
                    if (!isNull _btn3) then { ctrlDelete _btn3; };
                    if (!isNull _btn4) then { ctrlDelete _btn4; };
                    _hintShown = _hint;
                    _langShown = missionNamespace getVariable ["EEM_lang", "en"];
                    _last = _m;
                    _nullLogged = false;
                    // PLACEMENT. The game's top bar spans the screen at y = safezoneY + 2u .. 4u
                    // (u = pixelH * pixelGrid * 2, RscDisplayMain), with profile (1015), quit (106)
                    // and the Options / profile drop-downs (1004, 1005) at its RIGHT end. The EEM
                    // group sits UNDER the bar at the LEFT edge, where the game draws nothing: it
                    // cannot cover a game control at any resolution or UI scale. It is still tested
                    // at run time against the real rectangles of the game's controls (fn_mainPlace),
                    // the hidden hover drop-downs included, and moved down when one is in the way.
                    _uh = pixelH * pixelGrid * 2;
                    _uw = pixelW * pixelGrid * 2;
                    _btnH = 1.5 * _uh;
                    _gw = 12 * _uw;
                    _gh = (3 * _btnH) + (4 * pixelH);
                    _rects = [];
                    {
                        _rc = _m displayCtrl _x;
                        if (!isNull _rc) then { _rects pushBack (ctrlPosition _rc); };
                    } forEach [1001, 1002, 1003, 1004, 1005, 1011, 1012, 1013, 1014, 1015, 1111, 1112, 1113, 1114, 106, 1020, 1021, 1022, 1060, 1061, 1030, 1031, 10311, 1032, 1033, 156, 104];
                    _top = safeZoneY + (4 * _uh) + (4 * pixelH);
                    _rc = _m displayCtrl 1011;
                    if (!isNull _rc) then { _top = ((ctrlPosition _rc) select 1) + ((ctrlPosition _rc) select 3) + (4 * pixelH); };
                    _place = [safeZoneX + (4 * pixelW), _top, _gw, _gh, _rects, safeZoneY + safeZoneH - (4 * _uh), 4 * pixelH] call EEM_fnc_mainPlace;
                    _gx = _place select 0;
                    _gy = _place select 1;
                    diag_log text format ["[EEM] mainButton: EEM group at x=%1 y=%2 w=%3 h=%4 (u=%5, %6 game rects checked, clear=%7)", _gx, _gy, _gw, _gh, _uh, count _rects, _place select 2];
                    _btn = _m ctrlCreate ["RscButtonMenuMain", -1];
                    _btn ctrlSetPosition [_gx, _gy, _gw, _btnH];
                    _btn ctrlSetText ("      " + (["mb.app"] call EEM_fnc_tr));
                    _btn ctrlSetBackgroundColor (["color", "mmBg"] call EEM_fnc_dockGeom);
                    _btn ctrlSetTextColor (["color", "footOn"] call EEM_fnc_dockGeom);
                    _btn ctrlSetTooltip (["mb.app.tip"] call EEM_fnc_tr);
                    // Without the app (or the extension) the in-game EEM screen opens too, so the
                    // button always leads somewhere that works.
                    _btn ctrlAddEventHandler ["ButtonClick", {
                        private _r = [] call EEM_fnc_openApp;
                        // openApp answers a map; anything else (nil after a script error) is said as such.
                        private _what = "a map";
                        if (isNil "_r") then { _what = "nil"; _r = createHashMap; };
                        if (!(_r isEqualType createHashMap)) then { _what = typeName _r; _r = createHashMap; };
                        private _d = _r getOrDefault ["data", createHashMap];
                        private _how = "";
                        if (_d isEqualType createHashMap) then { _how = _d getOrDefault ["how", ""]; };
                        // The reason too: the two-PC run of 2026-12-14 logged "open app -> " (nothing)
                        // twenty times while the person kept clicking, and nobody could say why.
                        diag_log text format ["[EEM] mainButton: open app -> %1 (answer %2, error %3: %4)", ["none", _how] select (_how != ""), _what, _r getOrDefault ["error", "-"], _r getOrDefault ["message", ""]];
                        if (_how != "app") then { [] call EEM_fnc_mainOpen; };
                        // After the screen opened (its onLoad clears the note): say why the app did not.
                        if ((_how != "app") && {(_r getOrDefault ["message", ""]) != ""}) then { uiNamespace setVariable ["EEM_mmNote", _r getOrDefault ["message", ""]]; [] call EEM_fnc_mainScreenRefresh; };
                    }];
                    _btn ctrlEnable true;
                    _btn ctrlShow true;
                    _btn ctrlCommit 0;
                    // RscButtonMenu takes no image, so the logo is a separate picture created after
                    // the button (draws above it) and disabled (clicks go through to the button).
                    // Square in pixels: w_ui / pixelW == h_ui / pixelH.
                    _picH = _btnH * 0.7;
                    _picW = _picH * pixelW / pixelH;
                    _pic = _m ctrlCreate ["RscPictureKeepAspect", -1];
                    _pic ctrlSetPosition [_gx + (0.3 * _uw), _gy + (0.15 * _btnH), _picW, _picH];
                    _pic ctrlSetText "\eem\data\logo_ca.paa";
                    _pic ctrlEnable false;
                    _pic ctrlCommit 0;
                    // The in-game EEM screen (sessions, host, join, open in Eden): works without the app.
                    _btn4 = _m ctrlCreate ["RscButtonMenuMain", -1];
                    _btn4 ctrlSetPosition [_gx, _gy + _btnH + (2 * pixelH), _gw, _btnH];
                    _btn4 ctrlSetText (["mb.sessions"] call EEM_fnc_tr);
                    _btn4 ctrlSetBackgroundColor (["color", "mmBg"] call EEM_fnc_dockGeom);
                    _btn4 ctrlSetTextColor (["color", "footOff"] call EEM_fnc_dockGeom);
                    _btn4 ctrlSetTooltip (["mb.sessions.tip"] call EEM_fnc_tr);
                    _btn4 ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_mainOpen; }];
                    _btn4 ctrlCommit 0;
                    // "Open Eden at start" switch, last of the group.
                    _btn3 = _m ctrlCreate ["RscButtonMenuMain", -1];
                    _btn3 ctrlSetPosition [_gx, _gy + (2 * _btnH) + (4 * pixelH), _gw, _btnH];
                    _btn3 ctrlSetText ([] call EEM_fnc_edenStartLabel);
                    _btn3 ctrlSetBackgroundColor (["color", "mmBg"] call EEM_fnc_dockGeom);
                    _btn3 ctrlSetTextColor (["color", "tabOff"] call EEM_fnc_dockGeom);
                    _btn3 ctrlSetTooltip (["mb.edenStart.tip"] call EEM_fnc_tr);
                    _btn3 ctrlAddEventHandler ["ButtonClick", { (_this select 0) ctrlSetText ([] call EEM_fnc_edenStartToggle); }];
                    _btn3 ctrlCommit 0;
                    // fn_langApply re-labels these when the language changes on the main menu.
                    uiNamespace setVariable ["EEM_mbCtrls", [[_btn, "", "mb.app.tip"], [_btn3, "", "mb.edenStart.tip"], [_btn4, "mb.sessions", "mb.sessions.tip"]]];
                    uiNamespace setVariable ["EEM_mbEdenStart", _btn3];
                    if (_hint != "") then {
                        _btn2 = _m ctrlCreate ["RscButtonMenu", -1];
                        // Bottom centre, above the BI "All missions" button and clear of the spotlight tiles.
                        _hintY = safeZoneY + safeZoneH - (5 * _uh);
                        _btn2 ctrlSetPosition [0.5 - 0.405, _hintY, 0.81, 2 * _uh];
                        _btn2 ctrlSetText _hint;
                        _btn2 ctrlSetBackgroundColor (["color", "mmBg"] call EEM_fnc_dockGeom);
                        _btn2 ctrlSetTextColor (["color", "footOn"] call EEM_fnc_dockGeom);
                        _btn2 ctrlSetTooltip (["mb.retry.tip"] call EEM_fnc_tr);
                        _btn2 ctrlAddEventHandler ["ButtonClick", { [] spawn EEM_fnc_intentEden; }];
                        _btn2 ctrlCommit 0;
                    };
                    _cnt = count (allControls _m);
                    _lastMade = diag_tickTime;
                    diag_log text format ["[EEM] mainButton: EEM button on top of the main menu (%1 controls)", _cnt];
                };
            };
        };
        uiSleep 0.5;
    };
