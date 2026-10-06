    params ["_uuid", "_payload"];
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith {
        diag_log text format ["[EEM] applyType SKIP uuid=%1 (entity unresolved)", _uuid];
    };
    private _ot = _payload getOrDefault ["objectType", nil];
    private _lt = _payload getOrDefault ["logicType", nil];
    if (isNil "_ot" && {isNil "_lt"}) exitWith {
        diag_log text format ["[EEM] applyType SKIP uuid=%1 (payload has neither objectType nor logicType)", _uuid];
    };
    // The class must exist HERE: it comes from another machine.
    // Object type swap, the way the Attributes dialog does it: Cfg3DEN >> Object >>
    // AttributeCategories >> Type >> Attributes >> Type has data = "ItemClass"
    // (3den.pbo config.bin, 2026-10-06). set3DENObjectType is kept as a fallback:
    // AT52 measured that on its own it left the class read back unchanged.
    if (!isNil "_ot") then {
        if ((_ot isEqualType "") && {(_ot != "")}) then {
            if (isClass (configFile >> "CfgVehicles" >> _ot)) then {
                _ent set3DENAttribute ["ItemClass", _ot];
                private _now = [_ent, "itemClass"] call EEM_fnc_getAttr;
                if (!(_now isEqualTo _ot)) then {
                    diag_log text format ["[EEM] applyType uuid=%1: ItemClass write left class=%2, falling back to set3DENObjectType", _uuid, _now];
                    [_ent] set3DENObjectType _ot;
                };
            } else {
                diag_log text format ["[EEM] applyType REFUSED uuid=%1 (class %2 not in this installation)", _uuid, _ot];
            };
        };
    };
    if (!isNil "_lt") then {
        if ((_lt isEqualType "") && {(_lt != "")}) then {
            if (isClass (configFile >> "CfgVehicles" >> _lt)) then {
                [_ent] set3DENLogicType _lt;
            } else {
                diag_log text format ["[EEM] applyType REFUSED uuid=%1 (logic class %2 not in this installation)", _uuid, _lt];
            };
        };
    };
