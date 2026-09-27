    // Write one Eden attribute on an object or group, through the allowlist.
    //   [entity, key, value, remove] call EEM_fnc_setAttrSafe
    // Every remote transform and attribute goes through here, and it was once a silent
    // no-op (AGENTS.md §4.7). Keep its form: no private local read on a later line, no
    // if/else around the write (early exitWith only), never isNil on a params name
    // (test the argument count), remove flag compared with isEqualTo true (§4.4).
    // A variable [_key, _val] array works the same as a literal one.
    params ["_ent", "_key", "_val", "_remove"];
    if (isNull _ent) exitWith { diag_log "[EEM] setAttrSafe: null entity, dropped" };
    if ((count _this) < 2) exitWith { diag_log "[EEM] setAttrSafe: no attribute name, dropped" };

    // Removal: Eden has no "delete attribute" command, so the value is emptied; the
    // server fold drops the key from the op's remove flag.
    if (((_this select 3) isEqualTo true)) exitWith {
        if (_key isEqualTo "name") then { _ent set3DENAttribute ["name", ""]; };
        if (_key isEqualTo "description") then { _ent set3DENAttribute ["description", ""]; };
        if (_key isEqualTo "init") then { _ent set3DENAttribute ["init", ""]; };
        diag_log ("[EEM] setAttrSafe: cleared " + (str _key));
    };

    // [] is EEM's "absent" sentinel (EEM_fnc_getAttr) and is never written.
    if ((count _this) < 3) exitWith { diag_log ("[EEM] setAttrSafe: no value for " + (str _key)) };
    if (_val isEqualTo []) exitWith { diag_log ("[EEM] setAttrSafe: empty value for " + (str _key) + ", skipped") };

    // Remote input: init code and any key off the allowlist are refused.
    if (!([_key, _val] call EEM_fnc_attrAllowed)) exitWith { diag_log ("[EEM] setAttrSafe: refused by the allowlist: " + (str _key)) };

    // Per-call trace only in debug: a remote drag writes hundreds per second, each a
    // synchronous RPT write. In the debug form the write happens while the log string is built.
    if (missionNamespace getVariable ["EEM_debug", false]) exitWith {
        diag_log ("[EEM] setAttrSafe: " + (str _key) + " = " + (str _val) + " ret=" + (str (_ent set3DENAttribute [_key, _val])));
    };
    _ent set3DENAttribute [_key, _val];
