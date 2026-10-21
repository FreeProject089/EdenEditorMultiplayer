    // Called every 0.5 s by the main-menu loop (fn_mainButton). When "Open Eden at start" is ON and
    // this is the first main menu of the game process, ask intentEden to press Editor, pick the
    // terrain Eden was last on (EEM_edenStartWorld, saved by init3DEN; empty = the person picks)
    // and press Continue. The same machinery, Welcome-screen handling included (fn_welcomePlan),
    // as a launcher launch: a synthetic solo intent that is consumed once. No session is requested.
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
