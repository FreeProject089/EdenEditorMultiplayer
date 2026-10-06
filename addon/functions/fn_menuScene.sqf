    // Hide the Eden 3D icons and lines while the EEM window is open, and put them
    // back afterwards.
    //
    //   [true]   remember the current state, then hide
    //   [false]  restore exactly what was remembered (a no-op if nothing was)
    //
    // WHAT WAS WRONG. The first version read get3DENIconsVisible as a list of
    // [type, state] pairs and wrote back pairs. Measured in a real run
    // (2026-09-29): "hid 0 icon group(s) and 0 line group(s)", nothing hid, and
    // the terrain location name ("Camp Rogain", white text, map pin) still drew
    // ON TOP of the panel.
    //
    // THE REAL SHAPE (BIKI data, acemod/arma3-wiki dist): the getter returns TWO
    // booleans, [shownInMap, shownInScene], and the setter takes the same two:
    //     set3DENIconsVisible [showMap, showScene];   // same for lines
    // So hiding the scene overlay is [oldMap, false] and restoring is the array
    // the getter returned, unchanged. UNVERIFIED in an engine run: that these
    // two flags also cover the terrain location labels; the log line below
    // prints what the getter returned so the next run settles it.
    //
    // LOCATION LABELS (measured cause, game config 2026-10-06): see the
    // bis_fnc_3DENDrawLocations_show lever below, it is always applied.
    // OTHER LEVER, off by default: EEM_hideActions (missionNamespace), a list of
    // do3DENAction ids. do3DENAction on a toggle action FLIPS an unknown state, so
    // nothing is toggled unless the tester puts a name in the list, and the same
    // list is run again on restore to flip it back. Candidates to try, none
    // verified for location labels:
    //     ["ToggleMapIDs"]      known to exist; toggles the map object IDs
    //     names in the View menu of Display3DEN (config: display3DEN >> Controls
    //     >> MenuStrip >> Items >> View >> Items, each item's `action`)
    // Set it from the debug console before opening the window, e.g.
    //     missionNamespace setVariable ["EEM_hideActions", ["ToggleMapIDs"]];
    // and read the "menuScene:" lines of the RPT.
    params [["_hide", false, [false]]];
    if (!is3DEN) exitWith {
        diag_log "[EEM] menuScene: not in Eden, nothing to do";
    };
    private _hidden = missionNamespace getVariable ["EEM_sceneHidden", false];
    private _icons = [];
    private _lines = [];
    private _iconMap = true;
    private _lineMap = true;
    private _offIcons = [];
    private _offLines = [];
    private _acts = [];
    private _done = [];
    private _locOn = false;
    private _locBack = false;

    if (_hide) then {
        if (_hidden) then {
            diag_log "[EEM] menuScene: already hidden, keeping the first snapshot";
        } else {
            _icons = get3DENIconsVisible;
            _lines = get3DENLinesVisible;
            missionNamespace setVariable ["EEM_sceneIcons", _icons];
            missionNamespace setVariable ["EEM_sceneLines", _lines];
            missionNamespace setVariable ["EEM_sceneHidden", true];
            diag_log text format ["[EEM] menuScene: before hide icons=%1 lines=%2", _icons, _lines];
            if (_icons isEqualType []) then {
                if ((count _icons) > 0) then { _iconMap = _icons select 0; };
            };
            if (_lines isEqualType []) then {
                if ((count _lines) > 0) then { _lineMap = _lines select 0; };
            };
            _offIcons = [_iconMap, false];
            _offLines = [_lineMap, false];
            set3DENIconsVisible _offIcons;
            set3DENLinesVisible _offLines;
            diag_log text format ["[EEM] menuScene: set icons=%1 lines=%2, now icons=%3 lines=%4", _offIcons, _offLines, get3DENIconsVisible, get3DENLinesVisible];
            // FACT (3den.pbo Functions\fn_3DENDrawLocations.sqf, read 2026-10-06): the white
            // "Camp Rogain" text and the map pin are a draw3D handler (View > Locations,
            // action "[] call bis_fnc_3DENDrawLocations;", data "ToggleLocations") that draws
            // drawIcon3D with location_ca.paa + text _x while uiNamespace
            // bis_fnc_3DENDrawLocations_show is true. That flag is the lever: remember it,
            // set it false, put it back on close. No blind do3DENAction toggle needed.
            _locOn = uiNamespace getVariable ["bis_fnc_3DENDrawLocations_show", false];
            missionNamespace setVariable ["EEM_sceneLoc", _locOn];
            uiNamespace setVariable ["bis_fnc_3DENDrawLocations_show", false];
            diag_log text format ["[EEM] menuScene: location labels (bis_fnc_3DENDrawLocations_show) were %1, now false", _locOn];
            _acts = missionNamespace getVariable ["EEM_hideActions", []];
            if (_acts isEqualType []) then {
                {
                    if (_x isEqualType "") then {
                        do3DENAction _x;
                        _done pushBack _x;
                    };
                } forEach _acts;
            };
            missionNamespace setVariable ["EEM_sceneActions", _done];
            diag_log text format ["[EEM] menuScene: do3DENAction toggled %1 (EEM_hideActions)", _done];
        };
    } else {
        if (_hidden) then {
            _icons = missionNamespace getVariable ["EEM_sceneIcons", []];
            _lines = missionNamespace getVariable ["EEM_sceneLines", []];
            missionNamespace setVariable ["EEM_sceneHidden", false];
            if (_icons isEqualType []) then {
                if ((count _icons) > 1) then { set3DENIconsVisible _icons; };
            };
            if (_lines isEqualType []) then {
                if ((count _lines) > 1) then { set3DENLinesVisible _lines; };
            };
            _locOn = missionNamespace getVariable ["EEM_sceneLoc", false];
            _locBack = _locOn isEqualTo true;
            uiNamespace setVariable ["bis_fnc_3DENDrawLocations_show", _locBack];
            diag_log text format ["[EEM] menuScene: location labels restored to %1", _locOn];
            _done = missionNamespace getVariable ["EEM_sceneActions", []];
            if (_done isEqualType []) then {
                {
                    if (_x isEqualType "") then { do3DENAction _x; };
                } forEach _done;
            };
            missionNamespace setVariable ["EEM_sceneActions", []];
            diag_log text format ["[EEM] menuScene: restored icons=%1 lines=%2, re-toggled %3", _icons, _lines, _done];
        } else {
            diag_log "[EEM] menuScene: nothing was hidden, nothing to restore";
        };
    };
    true
