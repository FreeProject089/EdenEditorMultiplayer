    // Mission files (0.4.8): tell the extension which saved mission folder to sync.
    //
    //   [] call EEM_fnc_mfileBind  ->  bool (true = a bind was asked)
    //
    // Called when a session.state arrives, after an Eden load / new / save, and by the watcher of
    // init3DEN when the mission path changes. The extension does the checking: it accepts a folder
    // only if it exists, is named <mission>.<world> and holds mission.sqm (getMissionPath first,
    // then Documents\Arma 3[ - Other Profiles\<profile>]\{missions,mpmissions}). A joiner whose
    // open mission is not the session's <name>.<world> stays unbound and the dock says which name
    // to save as. mission.sqm itself is never synced: Eden rewrites it on every save and its
    // content is already synced live as operations.
    //
    // UNMEASURED in the engine: what getMissionPath and missionName return inside Eden for a saved
    // and for an unsaved mission. The raw values are logged first, on every call, for that reason.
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
    _res = "EEM" callExtension ["mfile.bind", [_name, _world, _prof, _path, _host]];
    diag_log text format ["[EEM] mfileBind: extension answered %1 (the result is in the extension log: MFILE bind candidate ...)", _res];
    true
