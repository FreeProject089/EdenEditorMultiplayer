    // ENGINE-VERIFIED 2026-09-27 in a real Eden session. This function used to
    // be a SILENT no-op: no RPT error, no log, no attribute written. Every
    // remote transform and every remote attribute therefore vanished, while
    // AT18 -- the same engine command called directly -- passed. Bypassing the
    // wrapper moved AT6c and AT18b from FAIL to PASS.
    //
    // The constructs that silently aborted it, all removed below:
    //   * `private _x = ...;` on one line, used on the next. The first version
    //     failed with "Variable undefined: _doremove" at the `if`.
    //   * `if (isNil "_key") exitWith {}` on a params-bound local. isNil did
    //     not see the local, so the guard fired on every call and the empty
    //     code block logged nothing. That is the worst possible failure: a
    //     no-op with zero evidence.
    //   * `if (...) then { } else { }` around the write.
    //
    // What is left is the minimum that provably works, plus the removal
    // semantics Phase 12 revert needs. RULES FOR THIS FUNCTION:
    //   1. no `private` local that is read on a later line;
    //   2. no if/else -- use early `exitWith`;
    //   3. never `isNil` a params-bound name: test the argument count;
    //   4. `set3DENAttribute [_key, _val]` with a VARIABLE array is verified
    //      equivalent to the literal form (AT18c, real run), so the wrapper
    //      does not need to build a literal.
    params ["_ent", "_key", "_val", "_remove"];
    if (isNull _ent) exitWith { diag_log "[EEM] setAttrSafe: null entity, dropped" };
    if ((count _this) < 2) exitWith { diag_log "[EEM] setAttrSafe: no attribute name, dropped" };

    // Removal (Phase 12 revert). Eden exposes no "delete attribute" command,
    // so an empty string is the closest faithful representation; the
    // server-side fold drops the key outright from the op's remove flag.
    if (((_this select 3) isEqualTo true)) exitWith {
        if (_key isEqualTo "name") then { _ent set3DENAttribute ["name", ""]; };
        if (_key isEqualTo "description") then { _ent set3DENAttribute ["description", ""]; };
        if (_key isEqualTo "init") then { _ent set3DENAttribute ["init", ""]; };
        diag_log ("[EEM] setAttrSafe: cleared " + (str _key));
    };

    // No value argument means the caller passed nothing, which is not the same
    // as an explicit nil. [] is EEM's "absent" sentinel (EEM_fnc_getAttr) and
    // is never written as a value.
    if ((count _this) < 3) exitWith { diag_log ("[EEM] setAttrSafe: no value for " + (str _key)) };
    if (_val isEqualTo []) exitWith { diag_log ("[EEM] setAttrSafe: empty value for " + (str _key) + ", skipped") };

    diag_log ("[EEM] setAttrSafe: " + (str _key) + " = " + (str _val) + " ret=" + (str (_ent set3DENAttribute [_key, _val])));
