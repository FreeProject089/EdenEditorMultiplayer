    params ["_ent", "_key", "_val", "_remove"];
    // BINARY form: entity set3DENAttribute [class, value].
    // try/catch is unavailable in SQF; guard defensively. [] is EEM's
    // "absent" sentinel (EEM_fnc_getAttr) — never write it as a value.
    if (isNil "_key" || {isNull _ent}) exitWith {};
    if (_this select 3) then {
        // Explicit removal (Phase 12 revert): clear the field rather than
        // writing a sentinel. Eden exposes no "delete attribute" command, so
        // an empty string is the closest faithful representation, and the
        // server-side fold drops the key outright from the op's `remove` flag.
        if (_key isEqualTo "name") then { _ent set3DENAttribute ["name", ""]; };
        if (_key isEqualTo "description") then { _ent set3DENAttribute ["description", ""]; };
        if (_key isEqualTo "init") then { _ent set3DENAttribute ["init", ""]; };
    } else {
        if (isNil "_val") exitWith {};
        if (_val isEqualTo []) exitWith {};
        _ent set3DENAttribute [_key, _val];
    };
