    // Call a function a compatibility sheet names, under the session's policy.
    //   [target, functionName, args, why] call EEM_fnc_compatCall  ->  [called, result]
    // The name must be an identifier that resolves to compiled code in missionNamespace
    // (CfgFunctions, or a global a mod's own init defines); it is looked up now, because an
    // Eden preview replaces the mission namespace. Nothing is compiled. The sheet must carry
    // the policy's consent (fn_compatAllowed). A missing "done" line after "start" in the RPT
    // means the mod's function aborted.
    if ((count _this) < 4) exitWith { diag_log "[EEM] compatCall REFUSED (needs [target, function, args, why])"; [false, nil] };
    private _target = _this select 0;
    private _fn = _this select 1;
    private _args = _this select 2;
    private _why = _this select 3;
    if (!(_fn isEqualType "") || {(count _fn) == 0} || {(count _fn) > 80}) exitWith { diag_log text format ["[EEM] compatCall REFUSED %1: bad function name", _target]; [false, nil] };
    private _bad = ({!((_x >= 48 && {_x <= 57}) || {(_x >= 65 && {_x <= 90})} || {(_x >= 97 && {_x <= 122})} || {_x == 95})} count (toArray _fn)) > 0;
    if (_bad) exitWith { diag_log text format ["[EEM] compatCall REFUSED %1: '%2' is not an identifier", _target, _fn]; [false, nil] };
    if (!([_target] call EEM_fnc_compatAllowed)) exitWith {
        diag_log text format ["[EEM] compatCall REFUSED %1 %2 (%3): the session's mod-code policy does not allow this sheet", _target, _fn, _why];
        ["warn", "compat", "policy refused", ["target", _target, "fn", _fn]] call EEM_fnc_log;
        ["op.fail", "compat-policy"] call EEM_fnc_diagCount;
        [false, nil]
    };
    private _code = missionNamespace getVariable [_fn, nil];
    // A miss is logged at debug level, not as a warning: a mod whose functions come from its CBA
    // XEH preInit (MP Object Scaler) has none for the first seconds of an Eden start and after
    // each preview, and its sheet lists EEM's own refresh first for that window. The counter
    // keeps a miss that never goes away visible in the report.
    if (isNil "_code") exitWith {
        ["compat.skip", "undefined"] call EEM_fnc_diagCount;
        ["debug", "compat", "call skipped, function not defined in this game", ["target", _target, "fn", _fn, "why", _why]] call EEM_fnc_log;
        [false, nil]
    };
    if (!(_code isEqualType {})) exitWith { diag_log text format ["[EEM] compatCall SKIP %1 %2 (%3): the name holds %4, not code", _target, _fn, _why, typeName _code]; [false, nil] };
    if (missionNamespace getVariable ["EEM_compatDiag", false]) then { diag_log text format ["[EEM] compatCall start %1 %2 (%3)", _target, _fn, _why]; };
    // Through EEM_compatIsolate (generated in fn_compatReviewed): the mod code runs one scope below
    // a "private" list of every local the reviewed mods assign, so its non-private assignments
    // stop there instead of reaching a local of this function or of its callers.
    private _iso = missionNamespace getVariable ["EEM_compatIsolate", nil];
    if (isNil "_iso") then { call EEM_fnc_compatReviewed; };
    _iso = missionNamespace getVariable ["EEM_compatIsolate", nil];
    if (isNil "_iso") exitWith { diag_log text format ["[EEM] compatCall REFUSED %1 %2 (%3): no isolation wrapper (fn_compatReviewed did not run)", _target, _fn, _why]; [false, nil] };
    if (!(_iso isEqualType {})) exitWith { diag_log text format ["[EEM] compatCall REFUSED %1 %2 (%3): the isolation wrapper is not code", _target, _fn, _why]; [false, nil] };
    private _res = [_args, _code] call _iso;
    if (missionNamespace getVariable ["EEM_compatDiag", false]) then { diag_log text format ["[EEM] compatCall done %1 %2", _target, _fn]; };
    if (isNil "_res") exitWith { [true, nil] };
    [true, _res]
