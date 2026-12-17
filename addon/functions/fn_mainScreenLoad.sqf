    // onLoad of RscDisplayEEMMain. The display comes as a parameter: findDisplay does not resolve
    // inside onLoad (AGENTS.md §4.11).
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith { diag_log "[EEM] mainScreenLoad: no display"; false };
    uiNamespace setVariable ["EEM_mmDisplay", _d];
    uiNamespace setVariable ["EEM_mmNote", ""];
    uiNamespace setVariable ["EEM_mmSig", ""];
    missionNamespace setVariable ["EEM_mmQueriedAt", -100];
    // Terrains: CfgWorldList is what the game's own terrain picker lists. Nothing is preselected
    // unless this profile chose a terrain before: hosting or opening Eden needs an explicit choice.
    private _lb = _d displayCtrl 313992;
    private _want = profileNamespace getVariable ["EEM_edenStartWorld", ""];
    if (!(_want isEqualType "")) then { _want = ""; };
    private _pick = -1;
    private _k = 0;
    private _name = "";
    private _desc = "";
    lbClear _lb;
    {
        _name = configName _x;
        if (isClass (configFile >> "CfgWorlds" >> _name)) then {
            _desc = getText (configFile >> "CfgWorlds" >> _name >> "description");
            if (_desc == "") then { _desc = _name; };
            _lb lbAdd _desc;
            _k = (lbSize _lb) - 1;
            _lb lbSetData [_k, _name];
            if ((toLower _name) isEqualTo (toLower _want)) then { _pick = _k; };
        };
    } forEach ("true" configClasses (configFile >> "CfgWorldList"));
    if (_pick >= 0) then { _lb lbSetCurSel _pick; };
    diag_log text format ["[EEM] mainScreenLoad: %1 terrain(s), preselected %2", lbSize _lb, _want];
    [_d] call EEM_fnc_mainStart;
    [] spawn { uiSleep 0.3; ["main"] call EEM_fnc_setupMaybe; ["maybe", "main"] call EEM_fnc_licenceNotice; };
    [_d] spawn {
        params ["_disp"];
        while { !isNull _disp } do {
            // Ask for the sessions once the socket is confirmed, then every 15 s.
            if (((missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true) && {((diag_tickTime - (missionNamespace getVariable ["EEM_mmQueriedAt", -100])) > 15)}) then {
                missionNamespace setVariable ["EEM_mmQueriedAt", diag_tickTime];
                ["sessions"] call EEM_fnc_dockQuery;
            };
            [] call EEM_fnc_mainScreenRefresh;
            uiSleep 0.5;
        };
        diag_log "[EEM] main screen: closed";
    };
    [] call EEM_fnc_mainScreenRefresh;
    true
