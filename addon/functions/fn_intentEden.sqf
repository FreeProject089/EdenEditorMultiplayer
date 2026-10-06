    // Main menu only: the launcher asked for Eden but the game is on the main menu.
    //
    //   [] spawn EEM_fnc_intentEden        (scheduled; fn_mainButton starts it)
    //
    // The reliable way into Eden is the launcher's command line (-world=<w> -editor):
    // the game then never shows a main menu and this never runs. This is the
    // FALLBACK for a game that was started some other way while an intent is
    // pending: it presses the main menu's Editor entry. That entry is found by its
    // text (the engine gives it no fixed idc we can rely on), and every control
    // text it saw is logged once, so a wrong guess is diagnosable from the RPT.
    // Not verified in the engine at the time of writing.
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) exitWith { diag_log "[EEM] intentEden: no intent map"; };
    if (!(uiNamespace getVariable ["EEM_intentPending", false])) exitWith { diag_log "[EEM] intentEden: nothing pending"; };
    if ((_i getOrDefault ["autoEden", true]) isEqualTo false) exitWith { diag_log "[EEM] intentEden: autoEden is off in the launcher settings, staying on the main menu"; };
    if (uiNamespace getVariable ["EEM_intentEdenTried", false]) exitWith { diag_log "[EEM] intentEden: already tried this process"; };
    uiNamespace setVariable ["EEM_intentEdenTried", true];
    private _t0 = diag_tickTime;
    private _done = false;
    private _seen = [];
    while { (!_done) && {(diag_tickTime - _t0) < 60} } do {
        if (!isNull (findDisplay 313)) then { _done = true; };
        private _d = findDisplay 0;
        if ((!_done) && {!isNull _d} && {(diag_tickTime - _t0) > 3}) then {
            private _hit = controlNull;
            {
                private _t = toUpper (ctrlText _x);
                if ((count _t) > 0) then { _seen pushBackUnique _t; };
                if ((_t find "EDITOR") == 0) then { if (isNull _hit) then { _hit = _x; }; };
                if ((_t find "DITEUR") >= 0) then { if (isNull _hit) then { _hit = _x; }; };
            } forEach (allControls _d);
            diag_log text format ["[EEM] intentEden: main menu texts seen: %1", _seen];
            if (!isNull _hit) then {
                diag_log text format ["[EEM] intentEden: activating the editor entry (text=%1)", ctrlText _hit];
                ctrlActivate _hit;
                _done = true;
            };
        };
        sleep 1.5;
    };
    if (isNull (findDisplay 313)) then {
        diag_log "[EEM] intentEden: Eden is not open; the person must press Editor (the launch intent stays pending for it)";
    };
    true
