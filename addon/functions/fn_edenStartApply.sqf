    // "Open Eden at start", polled by the main-menu loop (fn_mainButton).
    //   [] call EEM_fnc_edenStartApply  ->  true when it queued the open
    // On the first main menu of the game process, with no launch intent pending, it queues a
    // one-shot solo intent WITHOUT a terrain: fn_intentEden presses Editor and leaves the game's
    // terrain selection to the person (fn_edenStartRoute -> "choose"). No session is requested
    // and no default terrain is forced.
    private _on = profileNamespace getVariable ["EEM_openEdenAtStart", false];
    private _pending = uiNamespace getVariable ["EEM_intentPending", false];
    private _eden = !isNull (findDisplay 313);
    private _done = uiNamespace getVariable ["EEM_edenStartDone", false];
    private _menu = !isNull (findDisplay 0);
    private _plan = [_on, _pending, _eden, _done, _menu] call EEM_fnc_edenStartPlan;
    if (_plan != "open") exitWith { false };
    uiNamespace setVariable ["EEM_edenStartDone", true];
    private _i = createHashMapFromArray [["role", "solo"], ["autoEden", true], ["world", ""]];
    uiNamespace setVariable ["EEM_intent", _i];
    uiNamespace setVariable ["EEM_intentPending", true];
    diag_log "[EEM] edenStart: Open Eden at start is ON, no launch intent: opening the terrain selection for the person to choose";
    [] spawn EEM_fnc_intentEden;
    true
