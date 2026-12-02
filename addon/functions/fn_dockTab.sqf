    // Selects a dock page (0 Session, 1 People, 2 Copies, 3 Saves, 4 Settings) and requests its data.
    //   [n] call EEM_fnc_dockTab     [] re-applies the current page
    // Tabs 0-3 are the tab row (bright text and an amber underline when current); Settings is the
    // footer's third button (amber text when current). Colours come from fn_dockGeom (theme tokens).
    params [["_n", -1, [0]]];
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { false };
    private _ask = _n >= 0;
    if (_n < 0) then { _n = missionNamespace getVariable ["EEM_dockTab", 0]; };
    if (_n > 4) then { _n = 0; };
    missionNamespace setVariable ["EEM_dockTab", _n];
    profileNamespace setVariable ["EEM_dockTab", _n];
    if (!(ctrlShown _g)) then { [true] call EEM_fnc_dockShow; };
    // Folded: a page asked for (a tab, a menu entry) unfolds the dock first; a re-apply ([] from
    // dockShow, a preview return) keeps the rail and only remembers the page.
    private _fold = (missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true;
    if (_fold && {!_ask}) exitWith {
        diag_log text format ["[EEM] dockTab: folded, page %1 kept for the unfold", _n];
        true
    };
    if (_fold) then {
        missionNamespace setVariable ["EEM_dockCollapsed", false];
        profileNamespace setVariable ["EEM_dockCollapsed", false];
        [] call EEM_fnc_dockLayout;
    };
    private _on = ["color", "tabOn"] call EEM_fnc_dockGeom;
    private _off = ["color", "tabOff"] call EEM_fnc_dockGeom;
    private _grp = controlNull;
    private _btn = controlNull;
    for "_i" from 0 to 4 do {
        _grp = [313870 + _i] call EEM_fnc_dockCtrl;
        if (!isNull _grp) then { _grp ctrlShow (_i == _n); };
        _btn = [313865 + _i] call EEM_fnc_dockCtrl;
        if ((!isNull _btn) && {_i < 4}) then {
            if (_i == _n) then { _btn ctrlSetTextColor _on; } else { _btn ctrlSetTextColor _off; };
        };
        if (_i < 4) then {
            _btn = [314022 + _i] call EEM_fnc_dockCtrl;
            if (!isNull _btn) then { _btn ctrlShow (_i == _n); };
        };
    };
    _btn = [313869] call EEM_fnc_dockCtrl;
    if (!isNull _btn) then {
        if (_n == 4) then { _btn ctrlSetTextColor (["color", "footOn"] call EEM_fnc_dockGeom); } else { _btn ctrlSetTextColor (["color", "footOff"] call EEM_fnc_dockGeom); };
    };
    uiNamespace setVariable ["EEM_dockFlowSig", ""];
    if (_n == 0) then { ["sessions"] call EEM_fnc_dockQuery; };
    if (_n == 2) then { ["branch.list", ""] call EEM_fnc_sendCtrl; };
    if (_n == 3) then { [createHashMap] call EEM_fnc_actSnapshotList; };
    [] call EEM_fnc_dockRefresh;
    true
