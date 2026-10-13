    // Main menu only: the launcher asked for Eden but the game is on the main menu.
    //
    //   [] spawn EEM_fnc_intentEden        (scheduled; fn_mainButton starts it)
    //
    // The launcher passes -world=<w> -editor, which Arma sometimes ignores (measured
    // 2026-10-06, always after a first-run Welcome screen). This is the fallback: it
    // presses the main menu's Editor entry (idc 142, text fallback), then,
    // if the island selection screen appears, picks the intent's world and presses
    // Continue. Step decisions come from EEM_fnc_intentEdenNext. At most 3 attempts,
    // 20 s per step, 90 s overall; on failure a hint button is shown on the main menu
    // (uiNamespace EEM_edenHint) whose click runs this again.
    // Controls come from the game configs (docs/3DEN_API_AUDIT.md, "Read from the game configs"):
    // Editor = idc 142 of display 0, island screen = list 101 + title 24691 + Continue idc 1.
    // UNVERIFIED in the engine run: that ctrlActivate on idc 142 opens the island screen.
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) exitWith { diag_log "[EEM] intentEden: no intent map"; };
    if (!(uiNamespace getVariable ["EEM_intentPending", false])) exitWith { diag_log "[EEM] intentEden: nothing pending"; };
    if ((_i getOrDefault ["autoEden", true]) isEqualTo false) exitWith { diag_log "[EEM] intentEden: autoEden is off in the launcher settings, staying on the main menu"; };
    if (uiNamespace getVariable ["EEM_intentEdenRunning", false]) exitWith { diag_log "[EEM] intentEden: already running"; };
    uiNamespace setVariable ["EEM_intentEdenRunning", true];
    uiNamespace setVariable ["EEM_edenHint", ""];
    private _w = _i getOrDefault ["world", ""];
    private _wr = [_w] call EEM_fnc_intentWorld;
    private _worldOk = _wr select 0;
    private _hintW = _w;
    if (_w == "") then { _hintW = "your world"; };
    private _step = "wait";
    private _tries = 1;
    private _t0 = diag_tickTime;
    private _tStep = diag_tickTime;
    private _seen = [];
    private _dn = "";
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
    diag_log text format ["[EEM] intentEden: step wait (attempt 1) world=%1 worldOk=%2 reason=%3", _w, _worldOk, _wr select 1];
    if (!_worldOk) then {
        _msg = format ["Intent world: %1. Click Editor and choose a world yourself.", _wr select 1];
        uiNamespace setVariable ["EEM_edenHint", _msg];
        diag_log text format ["[EEM] intentEden: world refused (%1); the Editor is still opened, the person picks the world", _wr select 1];
    };
    while { (_step != "done") && {_step != "giveup"} && {(diag_tickTime - _t0) < 90} } do {
        _hit = controlNull;
        _isl = displayNull;
        private _m = findDisplay 0;
        private _eden = !(isNull (findDisplay 313));
        // The first-launch Welcome display (idd 999999) sits on top of the main menu and eats
        // clicks: do not spend steps or attempts while it is up (at most 60 s of waiting).
        if ((!isNull (findDisplay 999999)) && {_wCnt < 40}) then {
            _wCnt = _wCnt + 1;
            _t0 = diag_tickTime;
            _tStep = diag_tickTime;
            _m = displayNull;
            if (_wCnt == 1) then { diag_log "[EEM] intentEden: Welcome display is up, waiting for it to close"; };
        };
        if ((!_eden) && {!isNull _m}) then {
            // FACT (ui_f config.bin, RscDisplayMain >> Controls >> GroupSingleplayer >> Controls >> Editor):
            // idc 142. BI's own Editor spotlight does ctrlactivate (display displayctrl 142)
            // (scripts\GUI\RscDisplayMain.sqf). So the idc is the route; the text scan is the fallback.
            _hit = _m displayCtrl 142;
            if (!isNull _hit) then {
                if (_route != "idc142") then { _route = "idc142"; diag_log "[EEM] intentEden: route: Editor found by idc 142 (RscDisplayMain config)"; };
            };
            if (isNull _hit) then {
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
            // FACT (ui_f config.bin, RscDisplaySelectIsland): list idc 101 (lbData = world class),
            // title idc 24691, Continue = RscButtonMenuOK idc 1. Display3DENNew (idd 316) has the same 101/1.
            {
                private _d = _x;
                if (!(_d isEqualTo _m)) then {
                    _lb = _d displayCtrl 101;
                    _ti = _d displayCtrl 24691;
                    _ok = _d displayCtrl 1;
                    if ((!isNull _lb) && {(ctrlType _lb) == 5} && {!isNull _ti} && {!isNull _ok}) then {
                        _isl = _d;
                        if (_route2 != "idc101") then { _route2 = "idc101"; diag_log "[EEM] intentEden: route: island display found by idc 101/24691/1"; };
                    };
                };
            } forEach allDisplays;
            if (isNull _isl) then {
                {
                    private _d = _x;
                    if (!(_d isEqualTo _m)) then {
                        {
                            private _u = toUpper (ctrlText _x);
                            if ((_u find "CONTINUE") == 0) then { _isl = _d; };
                        } forEach (allControls _d);
                    };
                } forEach allDisplays;
                if (!isNull _isl) then {
                    if (_route2 != "text") then { _route2 = "text"; diag_log "[EEM] intentEden: route: island display found by TEXT (fallback)"; };
                };
            };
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
            if (_worldOk && {!isNil "EEM_fnc_intentEdenPick"}) then {
                diag_log "[EEM] intentEden: step pickWorld: choosing the world";
                [_isl, _w] call EEM_fnc_intentEdenPick;
            };
            if (!_worldOk) then { diag_log "[EEM] intentEden: step pickWorld: world refused, leaving the screen to the person"; };
            _tStep = diag_tickTime;
            _next = "pressEditor";
        };
        _step = _next;
        if ((_step != "done") && {_step != "giveup"}) then { sleep 1.5; };
    };
    if (isNull (findDisplay 313)) then {
        _msg = format ["Click Editor, choose %1, then Continue (automatic attempt failed).", _hintW];
        if ((uiNamespace getVariable ["EEM_edenHint", ""]) == "") then { uiNamespace setVariable ["EEM_edenHint", _msg]; };
        diag_log text format ["[EEM] intentEden: GIVE UP after %1 attempt(s), step=%2; hint shown on the main menu; intent stays pending", _tries, _step];
    };
    if (!isNull (findDisplay 313)) then { diag_log "[EEM] intentEden: step done: Eden is open"; };
    uiNamespace setVariable ["EEM_intentEdenRunning", false];
    true
