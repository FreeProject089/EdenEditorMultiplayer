    // K5 console.open {view}
    //   [args] call EEM_fnc_actConsoleOpen  ->  {ok, data:{view, opened:true}} | {ok:false, error, message}
    //
    // Opens the web console in the OS browser (the extension builds the address,
    // never SQF). view: git | activity | clients | status | sessions; anything else
    // is refused. openWebUi already tells the user what happened (toast); the
    // failure is returned too so the page can show it in place.
    params [["_a", createHashMap, [createHashMap]]];
    private _view = [_a, "view", "git"] call EEM_fnc_actArg;
    if !(_view in ["git", "activity", "clients", "status", "sessions"]) exitWith {
        ["bad-view", (["act.badView"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _g = [false] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _opened = [_view] call EEM_fnc_openWebUi;
    if !(_opened isEqualType true) then { _opened = false; };
    if (!_opened) exitWith {
        ["console-failed", (["act.consoleFailed"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    [createHashMapFromArray [["view", _view], ["opened", true]]] call EEM_fnc_actOk
