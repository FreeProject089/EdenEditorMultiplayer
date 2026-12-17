    // Autotest cases AT395-AT404: what this PC accepts from the network, on the game side.
    //   AT395 every row of the code-gate list shared with the server (tests/fixtures/code_keys.json)
    //         gets the server's verdict from EEM_fnc_isCodeKey
    //   AT396 the section exemption: Arma's own loading-screen texts under Scenario are text, the
    //         same names elsewhere are code
    //   AT397 the attributes the server names as code (ENH_HoldAction, Scenario.ENH_Airdrop /
    //         ENH_SPR) are refused while allow init code is off, whatever the value's type, and
    //         travel once it is on
    //   AT398 a mission attribute is refused by the server's rule, value-aware: a code name with a
    //         number is data, a name that merely contains "script" is not code
    //   AT399 the network-text cleaner (fn_netText): zero-width, bidi, C0, C1, DEL removed, length cut
    //   AT400 presence names and branches, version labels and branch names arrive cleaned
    //   AT401 everything touched is back as it was
    //   AT402 an attribute whose config expression compiles or runs _value is code (fn_attrRunsValue)
    //   AT403 op.rejected storage-full / rate-limited is said as a server limit, not as a lock, once per 15 s
    //   AT404 error storage-full on a write is said too; everything touched put back
    // Called from fn_atCoverage. Unscheduled (isNil): the frame pump must not hand a real frame to the
    // same functions halfway through a case. Nothing is sent: the frames fed in are local fixtures.
    isNil {
        private _sv = [
            missionNamespace getVariable ["EEM_allowInit", false],
            [missionNamespace getVariable "EEM_presenceCache"], [missionNamespace getVariable "EEM_presBuildLast"],
            [missionNamespace getVariable "EEM_snapshots"], [missionNamespace getVariable "EEM_branches"],
            [missionNamespace getVariable "EEM_presRx"], [missionNamespace getVariable "EEM_presRxAt"],
            [missionNamespace getVariable "EEM_presRxCount"], +(missionNamespace getVariable ["EEM_peerNames", createHashMap])
        ];
        private _bad = [];
        private _r = "";
        private _ok = false;

        // AT395 - the shared list, row by row. A mismatch names the row: the server and the game
        // disagree there, and one of them lets code through the other refuses (or the reverse).
        private _rows = call EEM_fnc_atCodeKeyCases;
        {
            _x params ["_nm", "_want"];
            if (!(([_nm] call EEM_fnc_isCodeKey) isEqualTo _want)) then { _bad pushBack format ["%1 (want %2)", _nm, _want]; };
        } forEach _rows;
        ["AT395.codeKeysShared", ((count _bad) == 0) && {(count _rows) >= 40}, format ["%1 rows, mismatches: %2", count _rows, _bad]] call EEM_fnc_atCheck;

        // AT396 - OnLoadMission under Scenario is Arma's loading-screen text; under another section,
        // or as an entity attribute, the same name is an event handler like any onLoad.
        _ok = (!(["OnLoadMission", "Scenario"] call EEM_fnc_isCodeKey)) && {!(["onLoadName", "scenario"] call EEM_fnc_isCodeKey)}
            && {["a.onLoadMission"] call EEM_fnc_isCodeKey} && {["OnLoadMission", "Multiplayer"] call EEM_fnc_isCodeKey}
            && {["onLoad", "Scenario"] call EEM_fnc_isCodeKey} && {["Scenario.onLoad"] call EEM_fnc_isCodeKey};
        ["AT396.codeKeySection", _ok, "Scenario OnLoadMission/onLoadName text; a.onLoadMission, Multiplayer OnLoadMission, Scenario onLoad code"] call EEM_fnc_atCheck;

        // AT397 - the named attributes, allow init off then on.
        missionNamespace setVariable ["EEM_allowInit", false];
        _bad = [];
        {
            _x params ["_k", "_p", "_v"];
            _r = [_k, _p, _v] call EEM_fnc_compatRule;
            if (_r == "") then { _bad pushBack format ["%1|%2 passed with allow init off", _k, _p]; };
        } forEach [["Object", "ENH_HoldAction", []], ["Object", "a.ENH_HoldAction", 0], ["Mission", "Scenario.ENH_Airdrop", 0], ["Mission", "Scenario.ENH_SPR", false]];
        _r = ["Mission", "Scenario.EEM_AT397_plain", 1] call EEM_fnc_compatRule;
        if (_r != "") then { _bad pushBack format ["a plain attribute refused: %1", _r]; };
        missionNamespace setVariable ["EEM_allowInit", true];
        {
            _x params ["_k", "_p", "_v"];
            _r = [_k, _p, _v] call EEM_fnc_compatRule;
            if (_r != "") then { _bad pushBack format ["%1|%2 refused with allow init on: %3", _k, _p, _r]; };
        } forEach [["Object", "ENH_HoldAction", []], ["Mission", "Scenario.ENH_Airdrop", 0], ["Mission", "Scenario.ENH_SPR", false]];
        missionNamespace setVariable ["EEM_allowInit", _sv select 0];
        ["AT397.namedCodeAttrs", (count _bad) == 0, str _bad] call EEM_fnc_atCheck;

        // AT398 - the mission-attribute gate, allow init off.
        missionNamespace setVariable ["EEM_allowInit", false];
        _bad = [];
        if (!(["onLoadMission", "Welcome", "Scenario"] call EEM_fnc_attrAllowed)) then { _bad pushBack "Scenario onLoadMission text refused"; };
        if (["onLoad", "hint 1", "Scenario"] call EEM_fnc_attrAllowed) then { _bad pushBack "Scenario onLoad code passed"; };
        if (["myInit2", "hint 1", "Scenario"] call EEM_fnc_attrAllowed) then { _bad pushBack "myInit2 code passed"; };
        if (["myInit2", ["a", "hint 1"], "Scenario"] call EEM_fnc_attrAllowed) then { _bad pushBack "myInit2 code inside an array passed"; };
        if (!(["myInit2", 5, "Scenario"] call EEM_fnc_attrAllowed)) then { _bad pushBack "a number under a code name refused"; };
        if (!(["myInit2", "", "Scenario"] call EEM_fnc_attrAllowed)) then { _bad pushBack "an empty string under a code name refused"; };
        if (!(["descriptionText", "plain words", "Scenario"] call EEM_fnc_attrAllowed)) then { _bad pushBack "descriptionText (contains script) refused"; };
        missionNamespace setVariable ["EEM_allowInit", _sv select 0];
        ["AT398.missionAttrGate", (count _bad) == 0, str _bad] call EEM_fnc_atCheck;

        // AT399 - the cleaner. Built from code points: the characters are invisible in this file.
        _bad = [];
        {
            _x params ["_in", "_n", "_want", "_what"];
            _r = [_in, _n] call EEM_fnc_netText;
            if (!(_r isEqualTo _want)) then { _bad pushBack format ["%1: got %2 (%3 chars)", _what, toArray _r, count _r]; };
        } forEach [
            [toString [72, 111, 8203, 115, 116], 48, "Host", "Ho<200B>st"],
            [toString [97, 8238, 98], 48, "ab", "a<202E>b"],
            [toString [133, 120], 48, "x", "<0085>x"],
            [toString [65279, 97, 173, 98, 8294, 99, 8297, 8206, 100], 48, "abcd", "FEFF, soft hyphen, 2066, 2069, 200E"],
            [toString [97, 10, 98, 13, 99, 9, 100, 127, 101, 1, 102, 159, 103], 48, "abcdefg", "LF CR TAB DEL SOH 009F"],
            [toString [79, 112, 233, 114, 97, 32, 21517, 21069], 48, toString [79, 112, 233, 114, 97, 32, 21517, 21069], "accents and CJK kept"],
            ["abcdefghijklmnop", 10, "abcdefg...", "cut to 10"],
            [12, 10, "", "a number"]
        ];
        // Toasts and the command card keep their line feeds, and only those.
        _r = [toString [97, 10, 98, 8203, 99, 13, 100], 48, true] call EEM_fnc_netText;
        if (!(_r isEqualTo (toString [97, 10, 98, 99, 100]))) then { _bad pushBack format ["line feeds kept: got %1", toArray _r]; };
        ["AT399.netText", (count _bad) == 0, str _bad] call EEM_fnc_atCheck;

        // AT400 - the receiving paths: a presence row, a version list, a branch list.
        _bad = [];
        private _row = createHashMapFromArray [["clientId", "at400_peer"], ["name", toString [72, 111, 8203, 115, 116]], ["branch", toString [109, 97, 8238, 105, 110]]];
        private _row2 = createHashMapFromArray [["clientId", "at400_blank"], ["name", toString [8203, 8238]], ["branch", 7]];
        [[_row, _row2]] call EEM_fnc_onPresenceState;
        if (("name" in _row2) || {!((_row2 get "branch") isEqualTo 7)}) then { _bad pushBack format ["a blank name is dropped, a non-string branch left alone: %1", toArray str _row2]; };
        if (!((_row get "name") isEqualTo "Host")) then { _bad pushBack format ["presence name %1", toArray (_row get "name")]; };
        if (!((_row get "branch") isEqualTo "main")) then { _bad pushBack format ["presence branch %1", toArray (_row get "branch")]; };
        [createHashMapFromArray [["v", 1], ["kind", "snapshot.list"], ["snapshots", [createHashMapFromArray [["revision", 4], ["label", toString [97, 8238, 98]], ["byName", toString [133, 120]]]]]]] call EEM_fnc_dispatchMsg;
        private _sn = (missionNamespace getVariable ["EEM_snapshots", []]) param [0, []];
        if (!(((_sn param [1, "?"]) isEqualTo "ab") && {(_sn param [3, "?"]) isEqualTo "x"})) then { _bad pushBack format ["version row %1", _sn]; };
        [createHashMapFromArray [["v", 1], ["kind", "branch.list"], ["current", "main"], ["branches", [createHashMapFromArray [["name", toString [102, 8203, 120]], ["base", 0], ["seq", 0]]]]]] call EEM_fnc_dispatchMsg;
        private _br = (missionNamespace getVariable ["EEM_branches", []]) param [0, []];
        if (!((_br param [0, "?"]) isEqualTo "fx")) then { _bad pushBack format ["branch row %1", _br]; };
        ["AT400.netTextWired", (count _bad) == 0, str _bad] call EEM_fnc_atCheck;

        // Put back what the cases touched: the presence draw data is rebuilt from the real list.
        private _pc = (_sv select 1) select 0;
        if (isNil "_pc") then { _pc = []; };
        missionNamespace setVariable ["EEM_presBuildLast", ["", -100]];
        [_pc] call EEM_fnc_onPresenceState;
        missionNamespace setVariable ["EEM_presenceCache", (_sv select 1) select 0];
        missionNamespace setVariable ["EEM_presBuildLast", (_sv select 2) select 0];
        missionNamespace setVariable ["EEM_snapshots", (_sv select 3) select 0];
        missionNamespace setVariable ["EEM_branches", (_sv select 4) select 0];
        missionNamespace setVariable ["EEM_presRx", (_sv select 5) select 0];
        missionNamespace setVariable ["EEM_presRxAt", (_sv select 6) select 0];
        missionNamespace setVariable ["EEM_presRxCount", (_sv select 7) select 0];
        missionNamespace setVariable ["EEM_peerNames", _sv select 8];   // names are merged, never dropped: the copy from before

        // AT401 - and it is.
        _ok = ((missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo (_sv select 0))
            && {((missionNamespace getVariable ["EEM_snapshots", []]) isEqualTo ((_sv select 3) param [0, []])) || {isNil {(_sv select 3) select 0}}}
            && {!("at400_peer" in (missionNamespace getVariable ["EEM_peerNames", createHashMap]))} && {!("at400_blank" in (missionNamespace getVariable ["EEM_peerNames", createHashMap]))};
        ["AT401.restored", _ok, format ["allowInit=%1", missionNamespace getVariable ["EEM_allowInit", false]]] call EEM_fnc_atCheck;

        // AT402 - the expression rule on literal config expressions.
        _bad = [];
        {
            _x params ["_ex", "_want"];
            if (!(([_ex] call EEM_fnc_attrRunsValue) isEqualTo _want)) then { _bad pushBack format ["%1 (want %2)", _ex, _want]; };
        } forEach [
            ["_this call compile _value", true], ["[] spawn compile (_value)", true], ["_value execVM 'x'", true],
            ["call  COMPILE" + (toString [10]) + "_value", true], ["_this setVariable ['code', compileFinal _value]", true],
            ["[_this, _value] call BIS_fnc_x", false], ["_this setVariable ['x', _value, true]", false], ["", false], ["call compile 'x'", false]
        ];
        ["AT402.expressionRunsValue", (count _bad) == 0, str _bad] call EEM_fnc_atCheck;

        // AT403 - the server's limit refusals (0.7.0), from fixtures through the real dispatch. Read
        // from state, not the log (the log keeps 5 lines per key a minute): the limit was said (its
        // time in EEM_limitSaidAt) and the lock path was not taken (no EEM_warnAt entry for the entity;
        // "locked by ?" was the old text).
        private _said0 = [uiNamespace getVariable "EEM_limitSaidAt"];
        private _uns0 = [uiNamespace getVariable "EEM_unsynced"];
        if (!isNil {_uns0 select 0}) then { _uns0 = [+(_uns0 select 0)]; };
        private _warn0 = +(missionNamespace getVariable ["EEM_warnAt", createHashMap]);
        missionNamespace setVariable ["EEM_warnAt", createHashMap];
        uiNamespace setVariable ["EEM_limitSaidAt", createHashMap];
        _bad = [];
        {
            [createHashMapFromArray [["v", 1], ["kind", "op.rejected"], ["code", _x], ["entityId", "ent_at403"], ["opId", "op_at403"]]] call EEM_fnc_dispatchMsg;
            if (!(_x in (uiNamespace getVariable ["EEM_limitSaidAt", createHashMap]))) then { _bad pushBack format ["%1: not said", _x]; };
        } forEach ["storage-full", "rate-limited"];
        if ("ent_at403" in (missionNamespace getVariable ["EEM_warnAt", createHashMap])) then { _bad pushBack "taken as a lock"; };
        private _t403 = (uiNamespace getVariable ["EEM_limitSaidAt", createHashMap]) getOrDefault ["storage-full", -1];
        [createHashMapFromArray [["v", 1], ["kind", "op.rejected"], ["code", "storage-full"], ["entityId", "ent_at403"], ["opId", "op_at403b"]]] call EEM_fnc_dispatchMsg;
        if (!(((uiNamespace getVariable ["EEM_limitSaidAt", createHashMap]) getOrDefault ["storage-full", -2]) isEqualTo _t403)) then { _bad pushBack "a second refusal within 15 s was said again"; };
        uiNamespace setVariable ["EEM_limitSaidAt", createHashMap];
        _r = ["storage-full", "op.rejected"] call EEM_fnc_serverLimit;
        if (!(_r isEqualTo (["msg.serverStorageFull"] call EEM_fnc_tr))) then { _bad pushBack format ["shown text %1", _r]; };
        if (!((["other", "error"] call EEM_fnc_serverLimit) isEqualTo "")) then { _bad pushBack "an unknown code was said"; };
        ["AT403.limitRefusalSaid", (count _bad) == 0, str _bad] call EEM_fnc_atCheck;

        // AT404 - an error storage-full on a write (a commit, a version, a mission file...).
        uiNamespace setVariable ["EEM_limitSaidAt", createHashMap];
        [createHashMapFromArray [["v", 1], ["kind", "error"], ["code", "storage-full"], ["detail", "at404"]]] call EEM_fnc_dispatchMsg;
        _ok = "storage-full" in (uiNamespace getVariable ["EEM_limitSaidAt", createHashMap]);
        uiNamespace setVariable ["EEM_limitSaidAt", _said0 select 0];
        uiNamespace setVariable ["EEM_unsynced", _uns0 select 0];
        missionNamespace setVariable ["EEM_warnAt", _warn0];
        ["AT404.storageFullErrorSaid", _ok, "an error storage-full is said as a server limit"] call EEM_fnc_atCheck;
    };
