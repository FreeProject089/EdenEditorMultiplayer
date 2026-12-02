    // Mission files: tell the extension which saved mission folder to sync.
    //   [] call EEM_fnc_mfileBind  ->  bool (true = a bind was asked)
    // The extension validates the folder (exists, named <mission>.<world>, holds mission.sqm).
    // mission.sqm itself is never synced: its content already travels live as ops.
    // What getMissionPath / missionName return in Eden for saved and unsaved missions is not
    // measured yet, so the raw values are logged on every call.
    private _path = "";
    private _name = "";
    private _world = "";
    private _prof = "";
    private _host = "0";
    private _on = true;
    private _res = [];
    _path = getMissionPath "";
    _name = missionName;
    _world = worldName;
    _prof = profileName;
    if ((missionNamespace getVariable ["EEM_mfHost", false]) isEqualTo true) then { _host = "1"; };
    _on = ((profileNamespace getVariable ["EEM_mfEnabled", true]) isEqualTo true);
    diag_log text format ["[EEM] mfileBind raw: getMissionPath=<%1> missionName=<%2> worldName=<%3> profileName=<%4> host=%5 enabled=%6", _path, _name, _world, _prof, _host, _on];
    missionNamespace setVariable ["EEM_mfBindKey", format ["%1|%2", _path, _name]];
    if (!_on) exitWith {
        "EEM" callExtension ["mfile.enable", ["0"]];
        diag_log "[EEM] mfileBind: mission file sync is off (user setting), nothing bound";
        false
    };
    "EEM" callExtension ["mfile.enable", ["1"]];
    // A member with the edit right may start file sync when nothing is announced yet, but only by
    // saving under the session's own name (the server checks the same): the 6th argument.
    private _sess = "";
    if ((missionNamespace getVariable ["EEM_myRole", ""]) in ["host", "admin", "editor"]) then { _sess = (call EEM_fnc_localCopyTarget) select 0; };
    diag_log text format ["[EEM] mfileBind: session name for a member announce: <%1>", _sess];
    _res = "EEM" callExtension ["mfile.bind", [_name, _world, _prof, _path, _host, _sess]];
    diag_log text format ["[EEM] mfileBind: extension answered %1 (the result is in the extension log: MFILE bind candidate ...)", _res];
    true
