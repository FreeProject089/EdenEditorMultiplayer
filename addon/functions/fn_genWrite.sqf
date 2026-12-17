    // Apply one generic attribute received from the network.
    //   [uuid, entity, kind, property, value] call EEM_fnc_genWrite  ->  bool (true = written)
    // property has no "a." prefix ("_layer" is the layer path). Remote input, so every
    // refusal is logged: the value must pass fn_genValid, the property must exist in this
    // installation's fn_attrSpec (a missing mod then shows in the log), and code applies
    // only while EEM_allowInit is on. genBase is refreshed from the engine afterwards so
    // the next capture does not send the value back.
    params ["_uuid", "_ent", "_kind", "_prop", "_val"];
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] genWrite SKIP key=%1 (entity not live)", _prop];
        false
    };
    if (!(_prop isEqualType "")) exitWith { false };
    if (_prop == "_layer") exitWith { [_ent, _val] call EEM_fnc_layerApply };
    // Stored state and clients before 0.6.0 still carry "a.order" on waypoints. The rank
    // travels as wpIndex; writing "order" here moves the waypoint and breaks the route.
    if ((_kind == "Waypoint") && {((toLower _prop) == "order")}) exitWith {
        if (!(missionNamespace getVariable ["EEM_onceWpOrderGen", false])) then {
            missionNamespace setVariable ["EEM_onceWpOrderGen", true];
            diag_log text format ["[EEM] genWrite REFUSED kind=Waypoint key=%1 uuid=%2 (the route rank travels as wpIndex; logged once)", _prop, _uuid];
        };
        false
    };
    if (!([_val] call EEM_fnc_genValid)) exitWith {
        diag_log text format ["[EEM] genWrite REFUSED kind=%1 key=%2 (value not plain data within bounds)", _kind, _prop];
        ["refused", _uuid, _kind, "", _prop, "remote_too_large", ""] call EEM_fnc_unsyncedRemote;
        false
    };
    private _class = "";
    if (_ent isEqualType objNull) then { _class = typeOf _ent; };
    if ((!(_ent isEqualType objNull)) && {(_kind != "Group")}) then { _class = [_ent, "itemClass", ""] call EEM_fnc_attrOr; };
    if (!(_class isEqualType "")) then { _class = ""; };
    private _known = false;
    private _isCode = false;
    private _typed = "";
    {
        if ((_x select 0) isEqualTo _prop) then { _known = true; _isCode = _x select 1; _typed = _x param [2, ""]; };
    } forEach ([_kind, _class] call EEM_fnc_attrSpec);
    private _diag = missionNamespace getVariable ["EEM_compatDiag", false];
    if (!_known) exitWith {
        // Kept for this uuid: a delete's undo preimage carries it back (fn_makeDeleteOp), so a
        // member without the mod never drops the value from the session.
        private _held = missionNamespace getVariable ["EEM_genHeld", createHashMap];
        missionNamespace setVariable ["EEM_genHeld", _held];
        private _hm = _held getOrDefault [_uuid, createHashMap];
        if (((count _hm) < 200) && {((count _held) < 5000)}) then { _hm set [_prop, _val]; _held set [_uuid, _hm]; };
        private _sk = missionNamespace getVariable ["EEM_genSkipped", createHashMap];
        missionNamespace setVariable ["EEM_genSkipped", _sk];
        if ((!(_prop in _sk)) && {((count _sk) < 200)}) then {
            _sk set [_prop, _class];
            diag_log text format ["[EEM] genWrite SKIP kind=%1 class=%2 key=%3 (attribute not defined in this installation; a mod used by the sender may be missing; the value is kept in the session)", _kind, _class, _prop];
        };
        if (_diag) then { diag_log text format ["[EEM] compatDiag HELD kind=%1 key=a.%2 uuid=%3 (not defined here, kept untouched)", _kind, _prop, _uuid]; };
        ["refused", _uuid, _kind, _class, _prop, "remote_mod_missing", ""] call EEM_fnc_unsyncedRemote;
        false
    };
    if (_isCode && {!(missionNamespace getVariable ["EEM_allowInit", false])}) exitWith {
        diag_log text format ["[EEM] genWrite REFUSED kind=%1 key=%2 (code while EEM_allowInit is off)", _kind, _prop];
        if (_diag) then { diag_log text format ["[EEM] compatDiag REFUSED kind=%1 key=a.%2 uuid=%3 (code sync off)", _kind, _prop, _uuid]; };
        ["refused", _uuid, _kind, _class, _prop, "remote_code_off", ""] call EEM_fnc_unsyncedRemote;
        false
    };
    if ((_typed != "") && {_val isEqualType ""} && {!(missionNamespace getVariable ["EEM_allowInit", false])}) exitWith {
        diag_log text format ["[EEM] genWrite REFUSED kind=%1 key=%2 (text in an attribute the config types %3 is treated as code while EEM_allowInit is off)", _kind, _prop, _typed];
        if (_diag) then { diag_log text format ["[EEM] compatDiag REFUSED kind=%1 key=a.%2 uuid=%3 (text in a %4 attribute, code sync off)", _kind, _prop, _uuid, _typed]; };
        ["refused", _uuid, _kind, _class, _prop, "remote_code_off", ""] call EEM_fnc_unsyncedRemote;
        false
    };
    private _why = [_kind, _prop, _val] call EEM_fnc_compatRule;
    if (_why != "") exitWith {
        diag_log text format ["[EEM] genWrite REFUSED kind=%1 key=%2 (%3)", _kind, _prop, _why];
        if (_diag) then { diag_log text format ["[EEM] compatDiag REFUSED kind=%1 key=a.%2 uuid=%3 (%4)", _kind, _prop, _uuid, _why]; };
        ["refused", _uuid, _kind, _class, _prop, (["remote_rule", "remote_code_off"] select (((_why find "allow init") >= 0) || {(_why find "<execute") >= 0})), ""] call EEM_fnc_unsyncedRemote;
        false
    };
    // A man's inventory is not an Eden attribute (see fn_attrOr): write it like the Arsenal
    // OK button does, setUnitLoadout then save3DENInventory, or Eden rebuilds the unit from
    // its config loadout on save and reload.
    private _done = false;
    if (_prop == "unitLoadout") then {
        if (_ent isEqualType objNull) then {
            if (_ent isKindOf "CAManBase") then {
                _ent setUnitLoadout _val;
                save3DENInventory [_ent];
                _done = true;
                private _after = getUnitLoadout _ent;
                if (_after isEqualTo _val) then {
                    diag_log text format ["[EEM] genWrite unitLoadout uuid=%1 applied (setUnitLoadout + save3DENInventory)", _uuid];
                } else {
                    diag_log text format ["[EEM] genWrite unitLoadout uuid=%1 applied but the unit holds a different loadout (an item class of the sender is not installed here?)", _uuid];
                };
            };
        };
        if (!_done) then {
            diag_log text format ["[EEM] genWrite SKIP unitLoadout uuid=%1 (not a man)", _uuid];
        };
    };
    if ((_prop == "unitLoadout") && {!_done}) exitWith { false };
    if (!_done) then { _ent set3DENAttribute [_prop, _val]; };
    if (missionNamespace getVariable ["EEM_debug", false]) then {
        diag_log text format ["[EEM] genWrite kind=%1 %2", _kind, _prop];
    };
    private _gb = missionNamespace getVariable ["EEM_genBase", createHashMap];
    private _mine = _gb getOrDefault [_uuid, nil];
    if (!isNil "_mine") then {
        private _now = [_ent, _prop, []] call EEM_fnc_attrOr;
        if (!(_now isEqualTo [])) then { _mine set [_prop, _now]; };
    };
    if (_diag) then { diag_log text format ["[EEM] compatDiag APPLIED kind=%1 key=a.%2 uuid=%3", _kind, _prop, _uuid]; };
    [_kind, _prop, _ent, _val] call EEM_fnc_compatRefresh;
    ["applied", _uuid, _prop] call EEM_fnc_unsyncedRemote;
    true
