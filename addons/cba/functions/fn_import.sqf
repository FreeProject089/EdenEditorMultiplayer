    // Bridge import for CBA_A3 (cba_settings): apply other members' mission settings here.
    //   [[[setting, [value, priority]] or [setting], ...]] call EEM_addon_cba_fnc_import  ->  "ok" | "busy" | reason
    // Each setting goes through CBA's own setter, cba_settings_fnc_set [setting, value, priority,
    // "mission", true]: it checks the value against the setting's type, writes cba_settings_hash
    // with set3DENMissionAttributes and runs the setting's change script, as Addon Options does.
    // [setting] alone resets it to its default (CBA then drops it from the hash).
    // A value CBA does not take here (a setting this PC lacks, a value out of its range, a setting
    // fixed by the mission's cba_settings.sqf) and code while code sync is off are held: the local
    // value is not sent back over the other member's until it changes here (EEM_addonCbaHeld).
    // While Addon Options is open the import waits ("busy"): closing it with OK writes the whole
    // mission tab from the dialog's copy, which would undo what was applied meanwhile.
    if (!is3DEN) exitWith { diag_log "[EEM] addon cba import SKIP: not in Eden"; "not in Eden" };
    if ((count _this) < 1) exitWith { diag_log "[EEM] addon cba import REFUSED: no list"; "no list" };
    private _list = _this select 0;
    if (!(_list isEqualType [])) exitWith { diag_log text format ["[EEM] addon cba import REFUSED: %1, not a list", typeName _list]; "not a list" };
    if (!isNull (findDisplay 151)) exitWith { diag_log "[EEM] addon cba import WAIT: Addon Options is open"; "busy" };
    private _fn = missionNamespace getVariable ["cba_settings_fnc_set", nil];
    if (isNil "_fn") exitWith { diag_log "[EEM] addon cba import SKIP: cba_settings_fnc_set is not defined"; "no function" };
    private _allow = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    private _reg = missionNamespace getVariable ["cba_settings_default", locationNull];
    private _regOk = ((_reg isEqualType locationNull) && {!isNull _reg}) || {(_reg isEqualType objNull) && {!isNull _reg}};
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _hp = uiNamespace getVariable ["EEM_addonCbaHeld", []];
    private _held = createHashMap;
    if ((_hp isEqualType []) && {(count _hp) == 2} && {(_hp select 0) isEqualTo _sid} && {(_hp select 1) isEqualType createHashMap}) then { _held = _hp select 1; } else { uiNamespace setVariable ["EEM_addonCbaHeld", [_sid, _held]]; };
    // The entry of a setting in cba_settings_hash now: [[value, priority]], or [] when absent.
    private _cur = {
        private _hh = "Scenario" get3DENMissionAttribute "cba_settings_hash";
        if (isNil "_hh") exitWith { [] };
        if (!((_hh isEqualType []) && {(count _hh) >= 3} && {(_hh select 1) isEqualType []} && {(_hh select 2) isEqualType []})) exitWith { [] };
        private _ix = (_hh select 1) findIf { (_x isEqualType "") && {(toLower _x) isEqualTo _this} };
        if (_ix < 0) exitWith { [] };
        [((_hh select 2) param [_ix, []])]
    };
    private _set = 0;
    private _cleared = 0;
    private _heldN = 0;
    private _k = "";
    private _v = [];
    private _want = [];
    private _type = "";
    private _txt = "";
    private _now = [];
    {
        if ((_x isEqualType []) && {(count _x) >= 1} && {(_x select 0) isEqualType ""}) then {
            _k = toLower (_x select 0);
            if ((count _x) == 1) then {
                ["cba_settings", "cba_settings_fnc_set", [_k, nil, 0, "mission", true], "bridge import (default)"] call EEM_fnc_compatCall;
                _want = [];
                _cleared = _cleared + 1;
            } else {
                _v = _x select 1;
                _type = "";
                if (_regOk) then { _type = (_reg getVariable [_k, []]) param [2, ""]; };
                if (!(_type isEqualType "")) then { _type = ""; };
                _type = toUpper _type;
                _txt = str _v;
                if ((((_txt find "<execute") >= 0) || {(_type != "LIST") && {(_txt find """") >= 0}}) && {!_allow}) then {
                    _want = ["code"];
                    diag_log text format ["[EEM] addon cba import HOLD %1: text value of a %2 setting is code while allow init code is off", _k, ([_type, "unknown"] select (_type == ""))];
                } else {
                    if ((_v isEqualType []) && {(count _v) == 2}) then {
                        ["cba_settings", "cba_settings_fnc_set", [_k, (_v select 0), (_v select 1), "mission", true], "bridge import"] call EEM_fnc_compatCall;
                        _want = [_v];
                        _set = _set + 1;
                    } else {
                        _want = ["shape"];
                        diag_log text format ["[EEM] addon cba import HOLD %1: %2 is not [value, priority]", _k, typeName _v];
                    };
                };
            };
            _held deleteAt _k;
            _now = _k call _cur;
            if (!(_now isEqualTo _want)) then {
                _held set [_k, _now];
                _heldN = _heldN + 1;
                if (!((_want param [0, []]) isEqualType "")) then { diag_log text format ["[EEM] addon cba import HOLD %1: CBA kept %2 here (not this PC's setting, a value out of range, or fixed by cba_settings.sqf)", _k, _now]; };
            };
        } else {
            diag_log text format ["[EEM] addon cba import SKIP: entry %1 is not [setting] or [setting, value]", _x];
        };
    } forEach _list;
    diag_log text format ["[EEM] addon cba import ok: %1 set, %2 reset, %3 held", _set, _cleared, _heldN];
    "ok"
