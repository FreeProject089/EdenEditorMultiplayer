    // This PC's own yes to an addon whose code EEM's maintainers have not read.
    //   ["key", record]      call EEM_fnc_addonTrust  ->  "id|fnA,fnB"  (the sheet's id and its functions, sorted)
    //   ["get", record]      call EEM_fnc_addonTrust  ->  bool (this PC said yes to exactly that)
    //   ["set", record, b]   call EEM_fnc_addonTrust  ->  bool (the new value; saved in the profile)
    // record: a sheet record of fn_compatScan (keys id, target, functions).
    // Stored as profileNamespace EEM_compatTrusted, a list of keys. The key holds the function names,
    // so an update of the addon that calls something new asks again instead of riding on the old yes.
    // A yes never relaxes the host's policy (fn_compatAllowed): it is one more condition, not a bypass.
    if ((count _this) < 2) exitWith { diag_log "[EEM] addonTrust: needs [mode, record]"; false };
    private _mode = _this select 0;
    private _rec = _this select 1;
    if (!(_rec isEqualType createHashMap)) exitWith { diag_log "[EEM] addonTrust: the record is not a HashMap"; [false, ""] select (_mode == "key") };
    private _id = _rec getOrDefault ["id", ""];
    if (!(_id isEqualType "") || {_id == ""}) then { _id = toLower (_rec getOrDefault ["target", ""]); };
    private _fns = +(_rec getOrDefault ["functions", []]);
    if (!(_fns isEqualType [])) then { _fns = []; };
    _fns = _fns select { _x isEqualType "" };
    _fns sort true;
    private _key = format ["%1|%2", _id, _fns joinString ","];
    if (_mode == "key") exitWith { _key };
    private _all = profileNamespace getVariable ["EEM_compatTrusted", []];
    if (!(_all isEqualType [])) then { _all = []; };
    if (_mode == "get") exitWith { _key in _all };
    if (_mode == "set") exitWith {
        private _on = (_this param [2, false]) isEqualTo true;
        _all = _all - [_key];
        if (_on) then { _all pushBack _key; };
        profileNamespace setVariable ["EEM_compatTrusted", _all];
        saveProfileNamespace;
        diag_log text format ["[EEM] addonTrust: %1 %2 on this PC", _key, ["no longer trusted", "trusted"] select _on];
        _on
    };
    diag_log text format ["[EEM] addonTrust: unknown mode %1", _mode];
    false
