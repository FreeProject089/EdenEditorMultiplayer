    // "Open Eden at start", polled by the main-menu loop (fn_mainButton). On the first main menu
    // of the game process it queues a one-shot solo intent for the last terrain
    // (EEM_edenStartWorld) and lets fn_intentEden open the editor. No session is requested.
    private _on = profileNamespace getVariable ["EEM_openEdenAtStart", false];
    private _pending = uiNamespace getVariable ["EEM_intentPending", false];
    private _eden = !isNull (findDisplay 313);
    private _done = uiNamespace getVariable ["EEM_edenStartDone", false];
    private _menu = !isNull (findDisplay 0);
    private _plan = [_on, _pending, _eden, _done, _menu] call EEM_fnc_edenStartPlan;
    if (_plan != "open") exitWith { false };
    uiNamespace setVariable ["EEM_edenStartDone", true];
    private _w = profileNamespace getVariable ["EEM_edenStartWorld", ""];
    if (!(_w isEqualType "")) then { _w = ""; };
    private _i = createHashMapFromArray [["role", "solo"], ["autoEden", true], ["world", _w]];
    uiNamespace setVariable ["EEM_intent", _i];
    uiNamespace setVariable ["EEM_intentPending", true];
    diag_log text format ["[EEM] edenStart: Open Eden at start is ON, opening the editor (terrain %1)", _w];
    [] spawn EEM_fnc_intentEden;
    true
