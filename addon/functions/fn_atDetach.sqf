    // AT80-AT84: detached join (D1), "Open Eden at start" (pure plan), toolbar icons shipped.
    // No network, nothing sent: the session variables are saved first and restored at the end.
    private _svJ = missionNamespace getVariable ["EEM_joined", false];
    private _svS = missionNamespace getVariable ["EEM_sessionId", ""];
    private _svD = missionNamespace getVariable ["EEM_detached", false];
    private _svL = missionNamespace getVariable ["EEM_listening", false];
    private _svI = missionNamespace getVariable ["EEM_inbox", []];

    private _p1 = [("Altis"), "Stratis", false] call EEM_fnc_detachPlan;
    private _p2 = ["Altis", "Stratis", true] call EEM_fnc_detachPlan;
    private _p3 = ["altis", "Altis", false] call EEM_fnc_detachPlan;
    private _p4 = ["", "Altis", false] call EEM_fnc_detachPlan;
    ["AT80a.detachPlan", (_p1 == "choose") && {(_p2 == "detached")} && {(_p3 == "same")} && {(_p4 == "same")}, format ["%1 %2 %3 %4", _p1, _p2, _p3, _p4]] call EEM_fnc_atCheck;

    private _st = createHashMapFromArray [["sessionId", "sess_at80"], ["world", "NoSuchTerrain"], ["detached", true]];
    [_st] call EEM_fnc_detachedEnter;
    private _okE = ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) && {((missionNamespace getVariable ["EEM_detachedWorld", ""]) == "NoSuchTerrain")} && {((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)};
    ["AT80b.detachedEnter", _okE, "EEM_detached, EEM_detachedWorld, EEM_joined set"] call EEM_fnc_atCheck;
    private _sent = [createHashMap] call EEM_fnc_sendOp;
    ["AT80c.detachedSendOp", (_sent isEqualTo false), format ["sendOp returned %1 while detached", _sent]] call EEM_fnc_atCheck;
    missionNamespace setVariable ["EEM_detached", _svD];
    missionNamespace setVariable ["EEM_detachedWorld", ""];
    missionNamespace setVariable ["EEM_joined", _svJ];
    missionNamespace setVariable ["EEM_sessionId", _svS];
    missionNamespace setVariable ["EEM_listening", _svL];
    missionNamespace setVariable ["EEM_inbox", _svI];

    private _e1 = [true, false, false, false, true] call EEM_fnc_edenStartPlan;
    private _e2 = [false, false, false, false, true] call EEM_fnc_edenStartPlan;
    private _e3 = [true, false, false, true, true] call EEM_fnc_edenStartPlan;
    private _e4 = [true, true, false, false, true] call EEM_fnc_edenStartPlan;
    private _e5 = [true, false, false, false, false] call EEM_fnc_edenStartPlan;
    private _e6 = [true, false, true, false, true] call EEM_fnc_edenStartPlan;
    ["AT81.edenStartPlan", (_e1 == "open") && {(_e2 == "none")} && {(_e3 == "none")} && {(_e4 == "none")} && {(_e5 == "wait")} && {(_e6 == "none")}, format ["%1 %2 %3 %4 %5 %6", _e1, _e2, _e3, _e4, _e5, _e6]] call EEM_fnc_atCheck;

    private _f1 = fileExists "\eem\data\tb_eem_ca.paa";
    private _f2 = fileExists "\eem\data\tb_copy_ca.paa";
    private _f3 = fileExists "\eem\data\tb_merge_ca.paa";
    private _f4 = fileExists "\eem\data\tb_app_ca.paa";
    private _f5 = fileExists "\eem\data\logo_ca.paa";
    ["AT82.iconsInPbo", _f1 && {_f2} && {_f3} && {_f4} && {_f5}, format ["eem %1 copy %2 merge %3 app %4 logo %5", _f1, _f2, _f3, _f4, _f5]] call EEM_fnc_atCheck;
    true
