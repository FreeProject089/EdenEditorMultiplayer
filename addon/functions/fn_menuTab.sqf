    params ["_tab"];
    if (!(_tab isEqualType 0)) then { _tab = 0; };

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
    private _panels = [
        [30, 31, 32, 33, 34, 35, 36, 37, 38, 79],
        [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 60, 61, 62, 63],
        [50, 52, 53, 100, 101, 102, 103, 110, 111, 112, 113, 114, 120, 121, 122, 123, 124],
        [80, 81, 82, 83, 84, 85, 86, 88, 89, 400, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 414, 415, 416, 417, 418, 419, 420, 421, 422, 423, 424, 425, 426, 427, 428, 429, 430, 431, 432, 433, 434, 435, 436, 437, 438, 439]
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
    private _tabs = [20, 21, 22, 23];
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
    if (_tab == 0) then { [] call EEM_fnc_menuRequestLobbies; };
    if (_tab == 2) then { [] call EEM_fnc_menuAbout; };
    if (_tab == 3) then { [] call EEM_fnc_menuShowYou; };
