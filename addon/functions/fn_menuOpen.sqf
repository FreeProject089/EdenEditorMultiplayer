    // THE ONE ENTRY POINT of the Eden Tools > Eden Multiplayer menu.
    //
    //   [view]            open the panel on that view
    //   [view, action]    ... and ask the page to do `action` (focus a form, start
    //                     a confirmation); connect / disconnect / save run here
    //
    // view   : status | sessions | git | activity | you | docs | about | snapshots
    //          | people | content   (the numbering of VIEWS in addon/ui-src/app.js)
    //          The panel has four places and a footer now: activity and snapshots are
    //          the Versions view (git), people is the Now view (status). The names stay
    //          accepted so every Eden menu entry keeps working; the page also maps them
    //          itself, and still gets the original name in "menu.act".
    // action : "" | connect | disconnect | create | switch | merge | save | restore
    //
    // How it reaches the page: the window is created if it is not open (the config
    // onLoad runs the one initialisation path), then the view is selected through
    // fn_menuTab ("nav" push) and the action travels as a "menu.act" push. Both
    // pushes wait in the panel queue until the page says HELLO, so they work on a
    // window that was opened a frame ago. A page that does not know "menu.act"
    // simply ignores it: the user still lands on the right view.
    //
    // Every exit leaves a trace in the RPT (AGENTS 4.7).
    params [["_view", "status", [""]], ["_action", "", [""]]];
    private _views = ["status", "sessions", "git", "activity", "you", "docs", "about", "snapshots", "people", "content"];
    private _target = _view;
    if (_view in ["activity", "snapshots"]) then { _target = "git"; };
    if (_view == "people") then { _target = "status"; };
    private _idx = _views find _target;
    private _ok = true;
    private _msg = createHashMap;
    if (_idx < 0) exitWith {
        diag_log text format ["[EEM] menuOpen: unknown view %1, nothing opened", _view];
        false
    };
    // One window only. The Eden entry points (menu item, toolbar button, shortcut)
    // can fire a second time right after the window closed: measured 2026-10-07,
    // a menuOpen 0.5 s after closeDialog re-created the dialog and AT12 saw "close
    // did not take". A close is never followed by a deliberate open within a
    // second and a half, so that call is dropped. An open window is reused.
    private _since = diag_tickTime - (uiNamespace getVariable ["EEM_lastUnload", -100]);
    if ((isNull (findDisplay 313831)) && (_since < 1.5)) exitWith {
        diag_log text format ["[EEM] menuOpen: ignored, the window closed %1 s ago (scheduled=%2)", _since, canSuspend];
        false
    };
    if (isNull (findDisplay 313831)) then {
        _ok = [] call EEM_fnc_menuStatus;
    };
    diag_log text format ["[EEM] menuOpen: view=%1 action=%2 window=%3", _view, _action, _ok];
    if (!_ok) exitWith {
        diag_log "[EEM] menuOpen: the window could not be created";
        false
    };
    [_idx] call EEM_fnc_menuTab;
    if (_action == "connect") exitWith {
        [] call EEM_fnc_menuConnect;
        true
    };
    if (_action == "disconnect") exitWith {
        [] call EEM_fnc_menuDisconnect;
        true
    };
    // A snapshot is cheap and harmless, so Save does not wait for the page: the
    // view opens AND the snapshot is requested (the answer shows in the list).
    if (_action == "save") exitWith {
        [] call EEM_fnc_menuSaveSnapshot;
        true
    };
    if (_action != "") then {
        _msg set ["view", _view];
        _msg set ["action", _action];
        ["menu.act", _msg] call EEM_fnc_panelPush;
    };
    true
