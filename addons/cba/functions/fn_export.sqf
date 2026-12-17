    // Bridge export for CBA_A3 (cba_settings): the mission settings, one entry per setting.
    //   call EEM_addon_cba_fnc_export  ->  [[setting, [value, priority]] or [setting, [value, priority], "hold"], ...] | false
    // CBA keeps them in the Scenario attribute cba_settings_hash, a CBA hash
    // ["#CBA_HASH#", [setting, ...], [[value, priority], ...], nil]: only settings that differ from
    // their default are in it. "hold" marks a setting this PC does not share: code while code sync
    // is off (a text value of a setting that is not a list, or any "<execute" link), or a value that
    // an import could not apply here (EEM_addonCbaHeld, kept until it changes here).
    // false (never []) when nothing can be read: an empty list would remove every setting.
    if (!is3DEN) exitWith {
        if (!(missionNamespace getVariable ["EEM_addonCbaExpLog", false])) then { missionNamespace setVariable ["EEM_addonCbaExpLog", true]; diag_log "[EEM] addon cba export: not in Eden, nothing exported (logged once)"; };
        false
    };
    private _h = "Scenario" get3DENMissionAttribute "cba_settings_hash";
    if (isNil "_h") exitWith {
        if (!(missionNamespace getVariable ["EEM_addonCbaExpLog", false])) then { missionNamespace setVariable ["EEM_addonCbaExpLog", true]; diag_log "[EEM] addon cba export: cba_settings_hash reads nil (logged once)"; };
        false
    };
    private _shapeOk = (_h isEqualType []) && {(count _h) >= 3} && {(_h select 0) isEqualTo "#CBA_HASH#"} && {(_h select 1) isEqualType []} && {(_h select 2) isEqualType []} && {(count (_h select 1)) == (count (_h select 2))};
    if (!_shapeOk) exitWith {
        if (!(missionNamespace getVariable ["EEM_addonCbaExpLog", false])) then { missionNamespace setVariable ["EEM_addonCbaExpLog", true]; diag_log text format ["[EEM] addon cba export: cba_settings_hash is not a CBA hash (%1), nothing exported (logged once)", typeName _h]; };
        false
    };
    private _keys = _h select 1;
    private _vals = _h select 2;
    private _allow = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    // CBA's setting registry (CBA_fnc_createNamespace: a location or an object): [default, name, type, ...].
    private _reg = missionNamespace getVariable ["cba_settings_default", locationNull];
    private _regOk = ((_reg isEqualType locationNull) && {!isNull _reg}) || {(_reg isEqualType objNull) && {!isNull _reg}};
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _hp = uiNamespace getVariable ["EEM_addonCbaHeld", []];
    private _held = createHashMap;
    if ((_hp isEqualType []) && {(count _hp) == 2} && {(_hp select 0) isEqualTo _sid} && {(_hp select 1) isEqualType createHashMap}) then { _held = _hp select 1; } else { uiNamespace setVariable ["EEM_addonCbaHeld", [_sid, _held]]; };
    private _out = [];
    private _seen = [];
    private _k = "";
    private _v = [];
    private _type = "";
    private _txt = "";
    private _code = false;
    for "_i" from 0 to ((count _keys) - 1) do {
        _k = _keys select _i;
        _v = _vals select _i;
        if ((_k isEqualType "") && {_v isEqualType []} && {(count _v) == 2}) then {
            _k = toLower _k;
            _seen pushBack _k;
            _type = "";
            if (_regOk) then { _type = (_reg getVariable [_k, []]) param [2, ""]; };
            if (!(_type isEqualType "")) then { _type = ""; };
            _type = toUpper _type;
            _txt = str _v;
            _code = ((_txt find "<execute") >= 0) || {(_type != "LIST") && {(_txt find """") >= 0}};
            if ((_k in _held) && {!((_held get _k) isEqualTo [_v])}) then { _held deleteAt _k; };
            if ((_k in _held) || {_code && {!_allow}}) then { _out pushBack [_k, _v, "hold"]; } else { _out pushBack [_k, _v]; };
        };
    };
    // A held setting that is at its default here (absent from the hash) stays held while absent.
    { if (!(_x in _seen)) then { if ((_y isEqualTo [])) then { _out pushBack [_x, [], "hold"]; } else { _held deleteAt _x; }; }; } forEach (+_held);
    _out
