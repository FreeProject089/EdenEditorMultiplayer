    // Selects a dock page and requests its data.
    //   [n] call EEM_fnc_dockTab  ->  true (false when the dock is not there)
    //   [] re-applies the current page
    // Pages: 0 Session, 1 People, 2 Work, 3 Help ("?" in the header), 4 Settings (header button),
    // 5 Mod compatibility (opened from Settings, so the Settings button stays lit), 6 Not shared
    // (opened from Work, so the Work tab stays lit), 7 Problem report (opened from Help, so "?" stays lit),
    // 8 Keyboard shortcuts (opened from Settings, like 5).
    // The three task tabs (on screen: Session, Work, People; the "tabs" table of fn_dockGeom) get
    // bright text and an amber underline when current; the two header buttons get amber text.
    // Colours come from fn_dockGeom (theme tokens).
    params [["_n", -1, [0]]];
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { false };
    private _ask = _n >= 0;
    if (_n < 0) then { _n = missionNamespace getVariable ["EEM_dockTab", 0]; };
    if (_n >= (count (["pages"] call EEM_fnc_dockGeom))) then { _n = 0; };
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
    private _lit = _n;
    if (_n == 6) then { _lit = 2; };
    [] call EEM_fnc_dockView;
    {
        _btn = [_x select 1] call EEM_fnc_dockCtrl;
        if (!isNull _btn) then {
            if ((_x select 0) == _lit) then { _btn ctrlSetTextColor _on; } else { _btn ctrlSetTextColor _off; };
        };
        _btn = [_x select 3] call EEM_fnc_dockCtrl;
        if (!isNull _btn) then { _btn ctrlShow ((_x select 0) == _lit); };
    } forEach (["tabs"] call EEM_fnc_dockGeom);
    {
        _btn = [_x select 0] call EEM_fnc_dockCtrl;
        if (!isNull _btn) then {
            if ((_n == (_x select 1)) || {(_n in [5, 8]) && {(_x select 1) == 4}} || {(_n == 7) && {(_x select 1) == 3}}) then { _btn ctrlSetTextColor (["color", "footOn"] call EEM_fnc_dockGeom); } else { _btn ctrlSetTextColor (["color", "footOff"] call EEM_fnc_dockGeom); };
        };
    } forEach [[313868, 3], [313869, 4]];
    uiNamespace setVariable ["EEM_dockFlowSig", ""];
    if (_n == 0) then { ["sessions"] call EEM_fnc_dockQuery; };
    // Work holds both the copies and the versions: ask for both lists.
    if (_n == 2) then {
        ["branch.list", ""] call EEM_fnc_sendCtrl;
        [createHashMap] call EEM_fnc_actSnapshotList;
    };
    if (_n == 5) then { call EEM_fnc_compatList; };
    [] call EEM_fnc_dockRefresh;
    true
