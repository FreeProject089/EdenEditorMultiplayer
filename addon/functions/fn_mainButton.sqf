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
            _wPlan = [uiNamespace getVariable ["EEM_intentPending", false], _i0 getOrDefault ["autoEden", true], true, diag_tickTime - _wSeen, _wTries, diag_tickTime - _wAct] call EEM_fnc_welcomePlan;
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
                if (_need) then {
                    if (!isNull _btn) then { ctrlDelete _btn; };
                    if (!isNull _btn2) then { ctrlDelete _btn2; };
                    if (!isNull _pic) then { ctrlDelete _pic; };
                    if (!isNull _btn3) then { ctrlDelete _btn3; };
                    _hintShown = _hint;
                    _last = _m;
                    _nullLogged = false;
                    _btn = _m ctrlCreate ["RscButtonMenu", -1];
                    // The BI top row sits at y = safezoneY + 2u (u = pixelH * pixelGrid * 2), so the
                    // free strip above it (h = 2u - 2 px, right aligned) is ours.
                    _uh = pixelH * pixelGrid * 2;
                    _btnH = (2 * _uh) - (2 * pixelH);
                    _btn ctrlSetPosition [safeZoneX + safeZoneW - 0.33, safeZoneY + pixelH, 0.31, _btnH];
                    _btn ctrlSetText "EEM - Eden Multiplayer";
                    _btn ctrlSetBackgroundColor [0.063, 0.075, 0.082, 0.92];
                    _btn ctrlSetTextColor [0.639, 0.749, 0.208, 1];
                    _btn ctrlSetTooltip "Open the Eden Multiplayer window (status, sessions, docs)";
                    _btn ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_mainOpen; }];
                    _btn ctrlEnable true;
                    _btn ctrlShow true;
                    _btn ctrlCommit 0;
                    // RscButtonMenu takes no image, so the logo is a separate picture created after
                    // the button (draws above it) and disabled (clicks go through to the button).
                    _picH = _btnH * 0.8;
                    _picW = _picH * pixelH / pixelW;
                    _pic = _m ctrlCreate ["RscPicture", -1];
                    _pic ctrlSetPosition [safeZoneX + safeZoneW - 0.33 + (0.2 * _picW), safeZoneY + pixelH + (0.1 * _btnH), _picW, _picH];
                    _pic ctrlSetText "\eem\data\logo_ca.paa";
                    _pic ctrlEnable false;
                    _pic ctrlCommit 0;
                    // "Open Eden at start" toggle, under the EEM button.
                    _btn3 = _m ctrlCreate ["RscButtonMenu", -1];
                    _btn3 ctrlSetPosition [safeZoneX + safeZoneW - 0.33, safeZoneY + pixelH + _btnH + (2 * pixelH), 0.31, _btnH * 0.8];
                    _btn3 ctrlSetText ([] call EEM_fnc_edenStartLabel);
                    _btn3 ctrlSetBackgroundColor [0.063, 0.075, 0.082, 0.92];
                    _btn3 ctrlSetTextColor [0.76, 0.79, 0.8, 1];
                    _btn3 ctrlSetTooltip "Open the Eden editor by itself the next time the game starts (click again to turn it off)";
                    _btn3 ctrlAddEventHandler ["ButtonClick", { (_this select 0) ctrlSetText ([] call EEM_fnc_edenStartToggle); }];
                    _btn3 ctrlCommit 0;
                    if (_hint != "") then {
                        _btn2 = _m ctrlCreate ["RscButtonMenu", -1];
                        // Bottom centre, above the BI "All missions" button and clear of the spotlight tiles.
                        _hintY = safeZoneY + safeZoneH - (5 * _uh);
                        _btn2 ctrlSetPosition [0.5 - 0.405, _hintY, 0.81, 2 * _uh];
                        _btn2 ctrlSetText _hint;
                        _btn2 ctrlSetBackgroundColor [0.063, 0.075, 0.082, 0.92];
                        _btn2 ctrlSetTextColor [0.95, 0.75, 0.2, 1];
                        _btn2 ctrlSetTooltip "Try to open the editor again (click Editor yourself if it fails)";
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
