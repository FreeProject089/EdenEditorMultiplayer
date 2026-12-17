    // Autotest cases AT70-AT76: generic attribute sync, code gate, copy/paste, resync.
    // A case whose precondition is missing here (no such attribute, no mod) is a SKIP
    // with the reason, never a PASS. Entities created here are deleted at the end.
    private _made = [];

    // AT70: what counts as code, what counts as plain data.
    private _c1 = ([ "init" ] call EEM_fnc_isCodeKey) && {([ "onActivation" ] call EEM_fnc_isCodeKey)} && {([ "x.condition" ] call EEM_fnc_isCodeKey)} && {([ "a.unitInit" ] call EEM_fnc_isCodeKey)};
    private _c2 = !(([ "description" ] call EEM_fnc_isCodeKey)) && {!(([ "activationType" ] call EEM_fnc_isCodeKey))} && {!(([ "skill" ] call EEM_fnc_isCodeKey))};
    ["AT70a.isCodeKey", _c1 && _c2, format ["code=%1 notCode=%2", _c1, _c2]] call EEM_fnc_atCheck;
    private _deep = [1];
    for "_i" from 1 to 9 do { _deep = [_deep]; };
    private _v1 = ([[[["a", 1], [true, 0.5]], []]] call EEM_fnc_genValid);
    private _v2 = !([createHashMap] call EEM_fnc_genValid) && {!([_deep] call EEM_fnc_genValid)} && {!([objNull] call EEM_fnc_genValid)} && {!([[1, createHashMap]] call EEM_fnc_genValid)};
    ["AT70b.genValid", _v1 && _v2, format ["plainOk=%1 hostileRefused=%2", _v1, _v2]] call EEM_fnc_atCheck;

    // AT73: the code gate on the receive side, in both positions.
    private _allow73 = missionNamespace getVariable ["EEM_allowInit", false];
    missionNamespace setVariable ["EEM_allowInit", false];
    private _off73 = ["init", "hint 'x'"] call EEM_fnc_attrAllowed;
    missionNamespace setVariable ["EEM_allowInit", true];
    private _on73 = ["init", "hint 'x'"] call EEM_fnc_attrAllowed;
    missionNamespace setVariable ["EEM_allowInit", _allow73];
    ["AT73a.codeGate", (_off73 isEqualTo false) && {(_on73 isEqualTo true)}, format ["off=%1 on=%2", _off73, _on73]] call EEM_fnc_atCheck;
    // The host's setting shares; it drives the gate on a PC that accepted this session's scripts
    // (fn_codeConsent, AT320 covers the refusal). A test session and its consent, all put back after.
    private _kl73 = "lobby" + ".state";
    private _sv73 = [];
    _sv73 = [missionNamespace getVariable ["EEM_sessionId", ""], uiNamespace getVariable ["EEM_connUrl", ""], +(profileNamespace getVariable ["EEM_codeConsent", []]), missionNamespace getVariable ["EEM_allowInitServer", false], missionNamespace getVariable ["EEM_allowInitKnown", false], missionNamespace getVariable ["EEM_joined", false], uiNamespace getVariable ["EEM_dockConfirm", []]];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_sessionId", "at73_sess"];
    uiNamespace setVariable ["EEM_connUrl", "ws://at73.test:8090"];
    ["set", true] call EEM_fnc_codeConsent;
    private _sm73 = createHashMapFromArray [["kind", _kl73], ["settings", createHashMapFromArray [["allowInit", true]]]];
    [_sm73] call EEM_fnc_applySessionSettings;
    private _got73 = missionNamespace getVariable ["EEM_allowInit", false];
    private _sm73b = createHashMapFromArray [["kind", _kl73], ["settings", createHashMapFromArray [["allowInit", false]]]];
    [_sm73b] call EEM_fnc_applySessionSettings;
    private _got73b = missionNamespace getVariable ["EEM_allowInit", true];
    missionNamespace setVariable ["EEM_sessionId", _sv73 select 0];
    uiNamespace setVariable ["EEM_connUrl", _sv73 select 1];
    profileNamespace setVariable ["EEM_codeConsent", _sv73 select 2];
    missionNamespace setVariable ["EEM_allowInitServer", _sv73 select 3];
    missionNamespace setVariable ["EEM_allowInitKnown", _sv73 select 4];
    missionNamespace setVariable ["EEM_joined", _sv73 select 5];
    uiNamespace setVariable ["EEM_dockConfirm", _sv73 select 6];
    ["apply"] call EEM_fnc_codeConsent;
    missionNamespace setVariable ["EEM_allowInit", _allow73];
    ["AT73b.hostSettingDrivesGate", (_got73 isEqualTo true) && {(_got73b isEqualTo false)}, format ["on=%1 off=%2", _got73, _got73b]] call EEM_fnc_atCheck;

    // AT71: a unit's loadout reads back and round-trips through genWrite.
    private _u71 = create3DENEntity ["Object", "B_Soldier_F", [20] call EEM_fnc_atPos];
    _made pushBack _u71;
    private _spec71 = ["Object", "B_Soldier_F"] call EEM_fnc_attrSpec;
    private _names71 = _spec71 apply { _x select 0 };
    diag_log text format ["[EEM-AT] AT71 spec(%1) first=%2", count _spec71, _names71 select [0, 40]];
    private _inv71 = "";
    if ("unitLoadout" in _names71) then { _inv71 = "unitLoadout"; };
    if ((_inv71 == "") && {("ammoBox" in _names71)}) then { _inv71 = "ammoBox"; };
    if (_inv71 == "") then {
        ["AT71.inventory", false, "no unitLoadout / ammoBox property in the spec of B_Soldier_F", "attribute name differs in this Eden build: run EEM_fnc_attrAudit and read the RPT"] call EEM_fnc_atCheck;
    } else {
        private _before71 = [_u71, _inv71, []] call EEM_fnc_attrOr;
        private _u71id = call EEM_fnc_newUuid;
        [_u71id, get3DENEntityID _u71] call EEM_fnc_registerEntity;
        private _w71 = [_u71id, _u71, "Object", _inv71, _before71] call EEM_fnc_genWrite;
        private _after71 = [_u71, _inv71, []] call EEM_fnc_attrOr;
        ["AT71.inventory", _w71 && {([_before71, _after71] call EEM_fnc_valEq)} && {([_before71] call EEM_fnc_genValid)}, format ["prop=%1 wrote=%2 type=%3", _inv71, _w71, typeName _before71]] call EEM_fnc_atCheck;
    };

    // AT72: same round trip for vehicle customisation and textures.
    private _v72 = create3DENEntity ["Object", "B_MRAP_01_F", [21] call EEM_fnc_atPos];
    _made pushBack _v72;
    private _spec72 = ["Object", "B_MRAP_01_F"] call EEM_fnc_attrSpec;
    private _n72 = _spec72 apply { _x select 0 };
    private _p72 = "";
    {
        if ((_p72 == "") && {(_x in _n72)}) then { _p72 = _x; };
    } forEach ["VehicleCustomization", "ObjectTextureCustom", "pylons"];
    diag_log text format ["[EEM-AT] AT72 spec(%1) property=%2", count _spec72, _p72];
    if (_p72 == "") then {
        ["AT72.vehicle", false, "no customisation property in the spec", "run EEM_fnc_attrAudit on a selected vehicle"] call EEM_fnc_atCheck;
    } else {
        private _b72 = [_v72, _p72, []] call EEM_fnc_attrOr;
        if (_b72 isEqualTo []) then {
            ["AT72.vehicle", false, format ["%1 reads back empty on a fresh vehicle", _p72], "nothing to round-trip (the value is empty by default)"] call EEM_fnc_atCheck;
        } else {
            private _id72 = call EEM_fnc_newUuid;
            [_id72, get3DENEntityID _v72] call EEM_fnc_registerEntity;
            private _w72 = [_id72, _v72, "Object", _p72, _b72] call EEM_fnc_genWrite;
            // The write runs the vanilla expression (BIS_fnc_initVehicle), which printed two
            // "Bad conversion: scalar" lines (RPT 2026-12-09): the value must still read back whole.
            private _a72 = [_v72, _p72, []] call EEM_fnc_attrOr;
            private _same72 = [_b72, _a72] call EEM_fnc_valEq;
            ["AT72.vehicle", _w72 && {_same72}, format ["prop=%1 wrote=%2 readBackSame=%3 before=%4 after=%5", _p72, _w72, _same72, _b72, _a72]] call EEM_fnc_atCheck;
        };
    };

    // AT74: a create op built from a live entity carries its attributes (a. keys, name),
    // so a paste is complete on the other side.
    _u71 set3DENAttribute ["name", "at74_unit"];
    private _snap74 = call EEM_fnc_snapshotLocal;
    private _rec74 = _snap74 getOrDefault [str (get3DENEntityID _u71), []];
    if ((count _rec74) < 5) then {
        ["AT74.pasteCarriesAttributes", false, "the unit is not in the local snapshot"] call EEM_fnc_atCheck;
    } else {
        private _op74 = ["entity.create", _rec74] call EEM_fnc_makeCreateOp;
        private _at74 = (_op74 get "payload") getOrDefault ["attrs", createHashMap];
        private _gen74 = (keys _at74) select { (_x select [0, 2]) == "a." };
        ["AT74.pasteCarriesAttributes", ((_at74 getOrDefault ["name", ""]) == "at74_unit") && {((count _gen74) > 0)}, format ["name=%1 generic=%2", _at74 getOrDefault ["name", "?"], count _gen74]] call EEM_fnc_atCheck;
        // AT74b: with code sync off a create op must not carry the init (the server would
        // refuse the whole create); with it on, it does.
        private _allow74 = missionNamespace getVariable ["EEM_allowInit", false];
        _u71 set3DENAttribute ["init", "at74init = 1;"];
        private _rec74b = (call EEM_fnc_snapshotLocal) getOrDefault [str (get3DENEntityID _u71), []];
        missionNamespace setVariable ["EEM_allowInit", false];
        private _off74 = ["entity.create", _rec74b] call EEM_fnc_makeCreateOp;
        missionNamespace setVariable ["EEM_allowInit", true];
        private _on74 = ["entity.create", _rec74b] call EEM_fnc_makeCreateOp;
        missionNamespace setVariable ["EEM_allowInit", _allow74];
        _u71 set3DENAttribute ["init", ""];
        private _aoff74 = (_off74 get "payload") getOrDefault ["attrs", createHashMap];
        private _aon74 = (_on74 get "payload") getOrDefault ["attrs", createHashMap];
        ["AT74b.createInitGated", (!("init" in _aoff74)) && {("init" in _aon74)}, format ["gateOff has init=%1, gateOn has init=%2", "init" in _aoff74, "init" in _aon74]] call EEM_fnc_atCheck;
    };

    // AT75: resync plan. A server entity missing here is planned as a create, a local one
    // the server lacks as a delete. Only the plan is checked; the queue is dropped unapplied.
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    private _last75 = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _ghost75 = call EEM_fnc_newUuid;
    private _ents75 = createHashMapFromArray [[_ghost75, createHashMapFromArray [["kind", "Object"], ["class", "B_Soldier_F"], ["position", [5, 5, 0]], ["rotation", [0, 0, 0]], ["attrs", createHashMap]]]];
    private _st75 = createHashMapFromArray [["entities", _ents75], ["connections", []]];
    private _kf75 = "sync.full" + ".state";
    private _m75 = createHashMapFromArray [["kind", _kf75], ["revision", _last75], ["state", _st75]];
    [_m75] call EEM_fnc_resyncApply;
    private _q75 = missionNamespace getVariable ["EEM_resyncQueue", []];
    private _stats75 = missionNamespace getVariable ["EEM_resyncStats", createHashMap];
    private _hasCreate75 = ((_q75 select { ((_x select 0) == "entity.create") && {((_x select 1) == _ghost75)} }) isNotEqualTo []);
    private _hasDelete75 = ((_q75 select { (_x select 0) == "entity.delete" }) isNotEqualTo []);
    missionNamespace setVariable ["EEM_resyncQueue", []];
    missionNamespace setVariable ["EEM_resyncStats", createHashMap];
    missionNamespace setVariable ["EEM_lastApplied", _last75];
    ["AT75.resyncPlan", _hasCreate75 && {_hasDelete75}, format ["create=%1 delete=%2 stats=%3", _hasCreate75, _hasDelete75, _stats75]] call EEM_fnc_atCheck;

    // AT76: a modded attribute; needs a mod that adds Eden attributes to a class.
    private _modCls76 = "";
    private _modProp76 = "";
    {
        if (_modCls76 == "") then {
            private _al76 = _x >> "Attributes";
            if (isClass _al76) then {
                private _src = toLower (configSourceMod _x);
                if ((_src != "") && {(_src != "a3")} && {(_src != "arma 3")}) then {
                    private _first76 = (configProperties [_al76, "isClass _x", true]) select 0;
                    if (!isNil "_first76") then {
                        _modCls76 = configName _x;
                        _modProp76 = getText (_first76 >> "property");
                    };
                };
            };
        };
    } forEach (configProperties [configFile >> "CfgVehicles", "isClass _x && {isClass (_x >> 'Attributes')}", true]);
    if ((_modCls76 == "") || {(_modProp76 == "")}) then {
        ["AT76.moddedAttribute", false, "no mod class with Eden attributes is loaded", "no mod loaded"] call EEM_fnc_atCheck;
    } else {
        private _sp76 = ["Object", _modCls76] call EEM_fnc_attrSpec;
        private _nm76 = _sp76 apply { _x select 0 };
        ["AT76.moddedAttribute", (_modProp76 in _nm76), format ["class=%1 property=%2 inSpec=%3", _modCls76, _modProp76, (_modProp76 in _nm76)]] call EEM_fnc_atCheck;
    };

    private _del = _made select { [_x] call EEM_fnc_entAlive };
    if ((count _del) > 0) then { delete3DENEntities _del; };
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    true
