    // Hide the Eden 3D icons, lines and location labels while the EEM window is open, and
    // restore them afterwards.
    //   [true]   remember the current state, then hide
    //   [false]  restore what was remembered (no-op if nothing was)
    // get3DENIconsVisible / get3DENLinesVisible return [shownInMap, shownInScene] and the setters
    // take the same pair, so hiding the scene is [oldMap, false].
    // EEM_hideActions (off by default) is a list of do3DENAction toggles to flip on hide and
    // flip back on restore; a toggle flips an unknown state, so nothing runs unless it is set.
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
            // Location labels are drawn by BI's fn_3DENDrawLocations while this uiNamespace flag
            // is true; turning the flag off hides them without a blind do3DENAction toggle.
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
