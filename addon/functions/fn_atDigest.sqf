    // Autotest cases AT123-AT127: the convergence digest's canonical numbers and strings.
    // The expected values come from tests/digest_canon.test.ts, which models this SQF in
    // float32 and checks it against the server's entityLine; here the engine checks the
    // same vectors. Pure functions only: nothing is sent, no state is touched.
    private _got = [];
    private _want = [];
    private _line = "";
    private _h = "";
    private _j = "";
    private _tie = "";

    // AT123 - fixed3: exactly 3 decimals, no exponent, no negative zero.
    _got = [];
    { _got pushBack ([_x] call EEM_fnc_fixed3); } forEach [12345.67, 30000.123, -1500.5, 1000000, -0.0004, 0, 359.99];
    _want = ["12345.670", "30000.123", "-1500.500", "1000000.000", "0.000", "0.000", "359.990"];
    ["AT123.fixed3", (_got isEqualTo _want), format ["got=%1 want=%2", _got, _want]] call EEM_fnc_atCheck;

    // AT124 - milliStr: integer thousandths read off the 3-decimal text (server: round(x*1000)).
    _got = [];
    { _got pushBack ([_x] call EEM_fnc_milliStr); } forEach [[12345.67, 23456.789, 5.5], [-0.0004, 0, 1000000], [30000.123, -1500.5, 0.25], [-0.012, 7.006, -12.5]];
    _want = ["12345670,23456789,5500", "0,0,1000000000", "30000123,-1500500,250", "-12,7006,-12500"];
    ["AT124.milliStr", (_got isEqualTo _want), format ["got=%1 want=%2", _got, _want]] call EEM_fnc_atCheck;

    // AT125 - one digest line after a type change, built as healLine builds it, and its hash.
    _line = "ent_at123|Object|O_Soldier_F|" + ([[12345.67, 23456.789, 5.5]] call EEM_fnc_milliStr) + "|" + ([[0, 0, 90.5]] call EEM_fnc_milliStr) + "|";
    _line = _line + "description=" + (["say ""hi"""] call EEM_fnc_digestJson) + ";name=" + (["Alpha"] call EEM_fnc_digestJson);
    _h = [_line] call EEM_fnc_djb2hex;
    ["AT125.digestLine", (_line isEqualTo 'ent_at123|Object|O_Soldier_F|12345670,23456789,5500|0,0,90500|description="say \"hi\"";name="Alpha"') && {_h == "2e6f9040"}, format ["line=%1 hash=%2 want=2e6f9040", _line, _h]] call EEM_fnc_atCheck;

    // AT126 - a non-ASCII name hashes like the server (toArray must give code points).
    _h = ["Zoé|Ж"] call EEM_fnc_djb2hex;
    ["AT126.djb2Unicode", (_h == "0e9c6ec9"), format ["got=%1 want=0e9c6ec9 codes=%2", _h, toArray "Zoé|Ж"]] call EEM_fnc_atCheck;

    // AT127 - the wire form: positions with 3 decimals, other numbers without an exponent.
    _j = [createHashMapFromArray [["position", [12345.67, 2.5, 0]]]] call EEM_fnc_hashToJson;
    _got = [_j, ([2500000] call EEM_fnc_numToJson), ([0.00014] call EEM_fnc_numToJson), ([1234.5] call EEM_fnc_numToJson)];
    _want = ['{"position":[12345.670,2.500,0.000]}', "2500000", "0.00014", "1234.500"];
    ["AT127.wireNumbers", (_got isEqualTo _want), format ["got=%1 want=%2", _got, _want]] call EEM_fnc_atCheck;

    // Measurement, not a check: how this engine rounds an exact tie. JS writes 0.063; a
    // digest only depends on it for a value that is exactly an odd multiple of 1/16.
    _tie = 0.0625 toFixed 3;
    diag_log text format ["[EEM-AT] measure: 0.0625 toFixed 3 = %1 (server JS: 0.063)", _tie];
    true
