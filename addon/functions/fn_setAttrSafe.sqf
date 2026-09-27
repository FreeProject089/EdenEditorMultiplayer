    params ["_ent", "_key", "_val", "_remove"];
    // BINARY form: entity set3DENAttribute [class, value].
    // try/catch is unavailable in SQF; guard defensively. [] is EEM's
    // "absent" sentinel (EEM_fnc_getAttr) — never write it as a value.
    if (isNil "_key" || {isNull _ent}) exitWith {};
    // CRITICAL: `if (_this select 3)` is a BUG when called with 3 arguments.
    // `_this select 3` is nil, and `if (nil)` THROWS ("Type Nothing, expected
    // Boolean") -- which aborted the whole statement, so set3DENAttribute was
    // NEVER reached. That silently disabled every transform and attribute
    // applied from a remote op (AT18.rawSetPosition passes, AT18b through this
    // wrapper fails -- ENGINE-VERIFIED 2026-09-27). Compare against true so a
    // missing/false flag is a plain false instead of a throw.
    private _doRemove = ((_this select 3) isEqualTo true);
    if (_doRemove) then {
        // Explicit removal (Phase 12 revert): clear the field rather than
        // writing a sentinel. Eden exposes no "delete attribute" command, so
        // an empty string is the closest faithful representation, and the
        // server-side fold drops the key outright from the op's remove flag.
        if (_key isEqualTo "name") then { _ent set3DENAttribute ["name", ""]; };
        if (_key isEqualTo "description") then { _ent set3DENAttribute ["description", ""]; };
        if (_key isEqualTo "init") then { _ent set3DENAttribute ["init", ""]; };
    } else {
        if (isNil "_val") exitWith {};
        if (_val isEqualTo []) exitWith {};
        private _r = _ent set3DENAttribute [_key, _val];
        diag_log text format ["[EEM] setAttrSafe key=%1 val=%2 ret=%3", _key, _val, _r];
    };

