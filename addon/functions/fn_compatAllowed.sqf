    // Whether the session lets this sheet run its mod's code here.
    //   [target] call EEM_fnc_compatAllowed  ->  bool
    // Policy EEM_compatCode, set by the host (session setting compatCode, fn_applySessionSettings):
    //   "off"      no sheet function runs;
    //   "reviewed" (default) only sheets whose every function is in EEM's reviewed list;
    //   "all"      any sheet, BUT a sheet with unreviewed functions also needs this PC's own yes
    //              (fn_addonTrust, asked in the Addons window, naming the addon and its author).
    //              The host decides for the session; nobody decides for this PC but its player.
    // A sheet that names no function carries no code and is always allowed.
    params [["_target", "", [""]]];
    private _rec = ([] call EEM_fnc_compatScan) getOrDefault [(toLower _target), nil];
    if (isNil "_rec") exitWith { false };
    if (!(_rec get "carriesCode")) exitWith { true };
    private _pol = missionNamespace getVariable ["EEM_compatCode", "reviewed"];
    if (!(_pol isEqualType "")) then { _pol = "reviewed"; };
    if (_pol == "off") exitWith { false };
    if ((_rec get "reviewed") isEqualTo true) exitWith { true };
    if (_pol != "all") exitWith { false };
    ["get", _rec] call EEM_fnc_addonTrust
