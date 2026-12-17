    // Frame-side watchdog of the launch intent, called by the pump (unscheduled, every frame).
    //   call EEM_fnc_launchWatch  ->  true when it sent the request itself
    // Scheduled scripts can sit still in Eden while frames keep running (AGENTS.md §4.27), and
    // the launch then waited for minutes. After 8 s in Eden this says so; after 15 s, with the
    // socket up and the right terrain, it sends the host or join request itself.
    if (!((uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true)) exitWith { false };
    if (isNull (findDisplay 313)) exitWith { uiNamespace setVariable ["EEM_lwEdenAt", -1]; false };
    private _stage = uiNamespace getVariable ["EEM_intentStage", ""];
    if (!(_stage in ["", "wait-eden", "plan", "wait-socket"])) exitWith { uiNamespace setVariable ["EEM_lwEdenAt", -1]; false };
    private _now = diag_tickTime;
    private _seen = uiNamespace getVariable ["EEM_lwEdenAt", -1];
    if (_seen < 0) then {
        uiNamespace setVariable ["EEM_lwEdenAt", _now];
        uiNamespace setVariable ["EEM_lwSaid", false];
        _seen = _now;
    };
    private _age = _now - _seen;
    if (_age < 8) exitWith { false };
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) exitWith { false };
    private _role = _i getOrDefault ["role", "host"];
    private _want = _i getOrDefault ["world", ""];
    private _worldOk = (_want == "") || {(toLower _want) isEqualTo (toLower worldName)};
    private _ws = (missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true;
    if (!((uiNamespace getVariable ["EEM_lwSaid", false]) isEqualTo true)) then {
        uiNamespace setVariable ["EEM_lwSaid", true];
        diag_log text format ["[EEM] stall: launch intent still pending %1 s after Eden opened (stage=%2, socket=%3, world ok=%4, scheduler beat %5 s ago)", round _age, _stage, _ws, _worldOk, round (_now - (uiNamespace getVariable ["EEM_mainBeat", -100]))];
        [(["launch.stalled"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    };
    if (_age < 15) exitWith { false };
    if (!(_role in ["host", "join"])) exitWith { false };
    if ((!_ws) || {!_worldOk}) exitWith { false };
    diag_log text format ["[EEM] stall: the scheduled launch is stuck at stage %1, sending the %2 request from the frame pump", _stage, _role];
    ["watchdog"] call EEM_fnc_intentRequest
