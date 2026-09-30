    params ["_tab"];
    if (!(_tab isEqualType 0)) then { _tab = 0; };
    // Upper bound, and it has to exist: _panels is indexed by _tab, and a value
    // past the end selects nothing rather than failing, so every panel would
    // stay on screen - the exact symptom the panel list exists to prevent.
    if ((_tab < 0) || {_tab > 0}) then { _tab = 0; };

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

    // One panel, which is the whole dialog. The five that stood here were

    // removed rather than hidden: ctrlShow on a flat list of flat controls is

    // not a container, and every screenshot of this dialog was a consequence

    // of pretending otherwise.

    private _panels = [

        [98]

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
    private _tabs = [];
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
    // No per-tab refresh any more: there is one panel, and the web window is
    // what asks the server for anything.
