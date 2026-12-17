    // Whether an attribute's config expression runs its value as SQF: then the attribute is code
    // whatever its name or control (fn_attrSpec puts it under the code gate).
    //   [expression] call EEM_fnc_attrRunsValue  ->  bool
    // "call compile _value", "_value execVM", "[] spawn compile _value", "compile(_value)"... Spaces,
    // line breaks and case are ignored. A value only passed along ("[_this, _value] call fnc",
    // "_this setVariable ['x', _value]") is data. Measured by AT402 on literal expressions.
    params [["_e", "", [""]]];
    _e = toLower _e;
    if ((_e find "_value") < 0) exitWith { false };
    _e = toString ((toArray _e) select { !(_x in [9, 10, 13, 32]) });
    (["compile_value", "compile(_value", "compilefinal_value", "compilefinal(_value", "execvm_value", "_valueexecvm", "call_value", "spawn_value", "compilescript[_value", "compilescript_value"] findIf { (_e find _x) >= 0 }) >= 0
