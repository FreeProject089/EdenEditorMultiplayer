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
    // BINARY form: [objects] set3DENObjectType classname
    if (!isNil "_ot") then {
        if ((_ot isEqualType "") && {(_ot != "")}) then { [_ent] set3DENObjectType _ot; };
    };
    if (!isNil "_lt") then {
        if ((_lt isEqualType "") && {(_lt != "")}) then { [_ent] set3DENLogicType _lt; };
    };
