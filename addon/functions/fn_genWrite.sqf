    // Apply ONE generic attribute received from the network.
    //
    //   [uuid, entity, kind, property, value] call EEM_fnc_genWrite  ->  bool (true = written)
    //
    // property is the Eden name WITHOUT the wire prefix "a." ("_layer" is the layer path).
    // Remote input, so every gate is here and every refusal is logged:
    //   * the value must be plain data within bounds (fn_genValid);
    //   * the property must be in the entity spec of THIS installation (fn_attrSpec). An
    //     attribute a local mod does not define cannot be written; it is skipped and the
    //     log names it, so a missing mod is visible instead of a silent divergence;
    //   * a code attribute (init, condition, statements, scripts) is applied only while
    //     EEM_allowInit is on (the session setting allowInit, set by the host).
    // Written with set3DENAttribute, the call the Attributes dialog makes. The genBase
    // entry of the entity is refreshed from what the engine now holds, so the next
    // capture does not send this value back.
    params ["_uuid", "_ent", "_kind", "_prop", "_val"];
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] genWrite SKIP key=%1 (entity not live)", _prop];
        false
    };
    if (!(_prop isEqualType "")) exitWith { false };
    if (_prop == "_layer") exitWith { [_ent, _val] call EEM_fnc_layerApply };
    if (!([_val] call EEM_fnc_genValid)) exitWith {
        diag_log text format ["[EEM] genWrite REFUSED kind=%1 key=%2 (value not plain data within bounds)", _kind, _prop];
        false
    };
    private _class = "";
    if (_ent isEqualType objNull) then { _class = typeOf _ent; };
    if ((!(_ent isEqualType objNull)) && {(_kind != "Group")}) then { _class = [_ent, "itemClass", ""] call EEM_fnc_attrOr; };
    if (!(_class isEqualType "")) then { _class = ""; };
    private _known = false;
    private _isCode = false;
    {
        if ((_x select 0) isEqualTo _prop) then { _known = true; _isCode = _x select 1; };
    } forEach ([_kind, _class] call EEM_fnc_attrSpec);
    if (!_known) exitWith {
        private _sk = missionNamespace getVariable ["EEM_genSkipped", createHashMap];
        missionNamespace setVariable ["EEM_genSkipped", _sk];
        if ((!(_prop in _sk)) && {((count _sk) < 200)}) then {
            _sk set [_prop, _class];
            diag_log text format ["[EEM] genWrite SKIP kind=%1 class=%2 key=%3 (attribute not defined in this installation; a mod used by the sender may be missing)", _kind, _class, _prop];
        };
        false
    };
    if (_isCode && {!(missionNamespace getVariable ["EEM_allowInit", false])}) exitWith {
        diag_log text format ["[EEM] genWrite REFUSED kind=%1 key=%2 (code while EEM_allowInit is off)", _kind, _prop];
        false
    };
    // The inventory of a man is not an Eden attribute (see fn_attrOr): it is written the way the
    // Arsenal OK button does it (3den.pbo / functions_f_bootcamp fn_arsenal, buttonOK): the loadout
    // is set on the unit, then save3DENInventory stores it in the mission so it survives a save and
    // a reload. Without the save, Eden would rebuild the unit from its config loadout.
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
    true
