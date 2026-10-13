    // Go to a view of the panel: 0 status (Now), 1 sessions, 2 git (Versions), 3 activity,
    // 4 you, 5 docs, 6 about, 7 snapshots, 8 people, 9 content (VIEWS in ui-src/app.js); the page maps 3 and 7 to Versions, 8 to Now.
    //
    // The window used to have five native panels and this hid and showed them
    // with ctrlShow, which is not a container and drew them on top of each other
    // in every screenshot. The panels are HTML views now and the page owns the
    // navigation; this only records the choice and tells the page. It needs no
    // display, so it works from onLoad (where findDisplay is still null) and from
    // the console, and it is safe with no panel open: the push is dropped and
    // logged.
    params ["_tab"];
    if (!(_tab isEqualType 0)) then { _tab = 0; };
    if ((_tab < 0) || {_tab > 9}) then { _tab = 0; };
    missionNamespace setVariable ["EEM_menuTab", _tab];
    ["nav", _tab] call EEM_fnc_panelPush;
    _tab
