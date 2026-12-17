    // Autotest cases AT123-AT127 and AT360-AT364: the convergence digest's canonical numbers and strings.
    // The expected values come from tests/digest_canon.test.ts, which models this SQF in
    // float32 and checks it against the server's entityLine; here the engine checks the
    // same vectors. Pure functions only: nothing is sent, no state is touched (AT360-AT364, the
    // link heal, borrow EEM_heal for a call and put it back).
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

    // AT360-AT364: the link heal (fn_healLinks). The plan is pure; AT362-AT364 put a made-up walk
    // in EEM_heal for one call and put the real one back. Nothing is sent and no link is touched.
    private _svHeal = [missionNamespace getVariable "EEM_heal"];
    private _pl = [];
    private _hl = [];
    private _wk = createHashMap;
    private _ks = [];
    private _r = false;
    private _r2 = false;

    // AT360 - plan: a Sync stored from the other end is the same link, a malformed row is counted
    // and skipped, what the server lacks is removed and what it has is added.
    _pl = ["plan", [["Sync", "ent_b", "ent_a"], ["Group", "ent_c", "ent_a"], ["", "ent_x", "ent_y"], ["TriggerOwner", "undefined", "ent_a"]], createHashMapFromArray [["Sync|ent_a|ent_b", ["Sync", "ent_a", "ent_b"]], ["TriggerOwner|ent_t|ent_a", ["TriggerOwner", "ent_t", "ent_a"]]], createHashMap, false] call EEM_fnc_healLinks;
    ["AT360.linkPlan", ((_pl select 0) isEqualTo [["Group", "ent_c", "ent_a"]]) && {(_pl select 1) isEqualTo [["TriggerOwner", "ent_t", "ent_a"]]} && {((_pl select 2) get "malformed") == 2} && {((_pl select 2) get "server") == 2}, format ["adds %1 removes %2 counts %3", _pl select 0, _pl select 1, str (_pl select 2)]] call EEM_fnc_atCheck;

    // AT361 - plan with a baseline: a link removed here and not sent yet is not put back, one added
    // here and not sent yet is not taken away; both are counted as pending.
    _pl = ["plan", [["Sync", "ent_a", "ent_b"]], createHashMapFromArray [["Group|ent_c|ent_a", ["Group", "ent_c", "ent_a"]]], createHashMapFromArray [["Sync|ent_a|ent_b", true]], true] call EEM_fnc_healLinks;
    ["AT361.linkPlanPending", ((_pl select 0) isEqualTo []) && {(_pl select 1) isEqualTo []} && {((_pl select 2) get "pendingAdd") == 1} && {((_pl select 2) get "pendingRemove") == 1}, format ["adds %1 removes %2 pendingAdd %3 pendingRemove %4", _pl select 0, _pl select 1, (_pl select 2) get "pendingAdd", (_pl select 2) get "pendingRemove"]] call EEM_fnc_atCheck;

    // AT362 - the hash: the keys in this engine's sort order, ";"-joined, DJB2, equal to the server's
    // links digest of the same three links (vector pinned in tests/digest_canon.test.ts). "hash" on
    // this Eden gives 8 hex characters (its own value is logged, not judged).
    _ks = ["TriggerOwner|ent_t|ent_a", "Sync|ent_a|ent_b", "Group|ent_c|ent_a"];
    _ks sort true;
    _hl = ["hash"] call EEM_fnc_healLinks;
    ["AT362.linkHash", (([_ks joinString ";"] call EEM_fnc_djb2hex) isEqualTo "ee7c492c") && {(_ks select 0) isEqualTo "Group|ent_c|ent_a"} && {(count (_hl select 0)) == 8}, format ["order %1, vector %2 want ee7c492c, this Eden %3 over %4 link(s)", _ks, [_ks joinString ";"] call EEM_fnc_djb2hex, _hl select 0, count (_hl select 1)]] call EEM_fnc_atCheck;

    // AT363 - a links page reaches the walk through fn_healOnDigests; one at the wrong offset stops
    // the walk instead of repairing from half a list.
    _wk = createHashMapFromArray [["busy", true], ["phase", "links"], ["rev", -77], ["linkRows", []]];
    missionNamespace setVariable ["EEM_heal", _wk];
    _r = [createHashMapFromArray [["kind", "sync.digests.page"], ["part", "links"], ["revision", -78], ["offset", 0], ["entries", []], ["done", true]]] call EEM_fnc_healOnDigests;
    private _stay = (_wk getOrDefault ["busy", false]) isEqualTo true;
    _r2 = [createHashMapFromArray [["kind", "sync.digests.page"], ["part", "links"], ["revision", -77], ["offset", 5], ["entries", []], ["done", false]]] call EEM_fnc_healOnDigests;
    ["AT363.linkPageRouting", (_r isEqualTo false) && _stay && {_r2 isEqualTo false} && {(_wk getOrDefault ["busy", true]) isEqualTo false}, format ["other rev ignored %1 (walk kept %2), bad offset %3 (walk stopped %4)", _r, _stay, _r2, (_wk getOrDefault ["busy", true]) isEqualTo false]] call EEM_fnc_atCheck;

    // AT364 - heal-rate-limited ends a walk that waits, and is only logged when none waits.
    _wk = createHashMapFromArray [["busy", true], ["phase", "links"], ["rev", -77], ["linkRows", []]];
    missionNamespace setVariable ["EEM_heal", _wk];
    _r = ["refused"] call EEM_fnc_healLinks;
    _r2 = ["refused"] call EEM_fnc_healLinks;
    missionNamespace setVariable ["EEM_heal", _svHeal select 0];
    ["AT364.linkRefused", (_r isEqualTo true) && {_r2 isEqualTo false} && {(_wk getOrDefault ["busy", true]) isEqualTo false}, format ["first %1 second %2 busy after %3", _r, _r2, _wk getOrDefault ["busy", true]]] call EEM_fnc_atCheck;

    true
