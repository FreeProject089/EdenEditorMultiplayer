    // Whether the first-start setup is due.
    //   [savedVersion, busy] call EEM_fnc_setupNeeded  ->  bool
    // savedVersion: profileNamespace EEM_setupVersion (0 when never run). busy: a session join,
    // a launch intent or the autotest is under way, so nothing may pop up now.
    // A release that adds questions raises the version: the literal 1 here and in fn_setupApply.
    // fn_setupHostCode's `< 1` only asks whether setup was ever answered: leave it.
    if ((count _this) < 2) exitWith { diag_log "[EEM] setupNeeded: needs [savedVersion, busy]"; false };
    private _v = _this select 0;
    private _busy = (_this select 1) isEqualTo true;
    if (!(_v isEqualType 0)) then { _v = 0; };
    if (_busy) exitWith { false };
    _v < 1
