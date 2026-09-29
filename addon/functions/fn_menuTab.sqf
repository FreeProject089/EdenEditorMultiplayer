    params ["_tab"];
    if (!(_tab isEqualType 0)) then { _tab = 0; };
    // Upper bound, and it has to exist: _panels is indexed by _tab, and a value
    // past the end selects nothing rather than failing, so every panel would
    // stay on screen - the exact symptom the panel list exists to prevent.
    if ((_tab < 0) || {_tab > 5}) then { _tab = 0; };

    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuTab: dialog not found, nothing to switch";
    };

    // Show one panel, hide the others. Hidden via ctrlShow rather than
    // deleted, so switching tabs never rebuilds a control the user was typing
    // into: the code and password fields keep their content across a round trip
    // to the About tab and back.
    //
    // The ABOUT list is 50, 100-103, 110-114, 120-124 and NOT 51. That tab used
    // to be a single RscStructuredText on idc 51; the engine rejects structured
    // text markup (see fn_menuAbout), so it became fourteen RscText controls.
    // The list was not updated, so those fourteen were in no panel at all and
    // never hidden: the About text was drawn on top of the Join and Host fields
    // on every open. Visible in a screenshot, 2026-09-27.
    // The eight defaults on the YOU tab are idc 200..207. They were 400..439 when
    // the tab carried a forty-cell grid; the hex field (87) replaced the grid and
    // the numbers went with it. A stale entry here is not a harmless leftover:
    // the control no longer exists, so the cell is in no panel and never hidden.
    //
    // idc 78, the "Private" visibility button, sat in the 70..78 chrome range and
    // was therefore in no panel: it rendered on top of whichever tab was open.
    // It is in the Host group below. A control that is in no group at all is a
    // control nobody ever hides, which is the whole class of bug here, so
    // tools/check_dialog.cjs now fails the build on it instead of leaving it to
    // a screenshot. The deliberately always-visible controls - chrome 10-15, 19,
    // the tab strip 20-24 and the footer 70-77 - are listed in that check as
    // _chrome, so "unowned" has no accidental case left.
    private _panels = [
        [30, 31, 32, 33, 34, 35, 36, 37, 38, 79],
        [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 60, 61, 62, 63, 78],
        [50, 52, 53, 100, 101, 102, 103, 110, 111, 112, 113, 114, 120, 121, 122, 123, 124],
        [80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 200, 201, 202, 203, 204, 205, 206, 207],
        // The GIT tab, every idc of every one of its controls. An idc that is wired
        // but missing from this list is a control that is never hidden, which is
        // how four panels ended up drawn on top of each other.
        [129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143],
        // Home, the landing panel. It has no tab button on purpose: the tab
        // strip is the in-game way in, and Home is where you land before you
        // choose to use it.
        [97, 98, 99]
    ];
    for "_i" from 0 to (count _panels) - 1 do {
        {
            private _c = _d displayCtrl _x;
            if (!isNull _c) then { _c ctrlShow (_i == _tab); };
        } forEach (_panels select _i);
    };

    // Tab buttons: the active one reads bright, the others dim.
    //
    // `if (!isNull _c) exitWith { ... }` was here and it is a trap worth naming:
    // exitWith inside a forEach block leaves the WHOLE FUNCTION, not the
    // iteration, so the first button ended the run. The remaining buttons kept
    // the config's colour and everything below this loop - the per-tab refresh,
    // the lobby request - never executed. An if/then is the whole difference.
    private _tabs = [20, 21, 22, 23, 24];
    {
        private _c = _d displayCtrl _x;
        if (!isNull _c) then {
            if (_x == (20 + _tab)) then {
                _c ctrlSetTextColor [0.949, 0.957, 0.961, 1];
            } else {
                _c ctrlSetTextColor [0.545, 0.584, 0.612, 1];
            };
        };
    } forEach _tabs;

    missionNamespace setVariable ["EEM_menuTab", _tab];

    // The Join tab is the one that shows live data, so ask for it on entry
    // rather than making the user press Refresh to see an empty list.
    // Home asks for nothing: it is a window into a window, and refreshing it
    // from the server would be a request whose answer it cannot show.
    if (_tab == 0) then { [] call EEM_fnc_menuRequestLobbies; };
    if (_tab == 2) then { [] call EEM_fnc_menuAbout; };
    if (_tab == 3) then { [] call EEM_fnc_menuShowYou; };
    // The GIT tab asks for a fresh list as well as rendering the cache: a branch
    // list that is stale when you open the panel is worse than no list.
    if (_tab == 4) then { [] call EEM_fnc_gitShow; [] call EEM_fnc_menuBranches; [] call EEM_fnc_menuSnapshots; };
