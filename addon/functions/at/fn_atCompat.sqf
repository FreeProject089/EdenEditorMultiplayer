    // Autotest cases AT201-AT232: mod compatibility (docs/dev/mod-compat.md), called by fn_atCoverage.
    // A separate function so a compile failure only loses these cases; locals are declared at
    // the top (AGENTS.md §4.15). Every case restores what it changes: test entries added to the
    // sheet tables are removed, the policy and switches are put back, the one Eden object AT220
    // and AT221 create is deleted.
    // A case that needs a mod SKIPs with a reason when the mod is not loaded.
    private _sheets = createHashMap;
    private _spec = [];
    private _typed = [];
    private _ok = false;
    private _rm = createHashMap;
    private _nm = createHashMap;
    private _r1 = "";
    private _r2 = "";
    private _r3 = "";
    private _r4 = "";
    private _r5 = "";
    private _c1 = [];
    private _c2 = [];
    private _c3 = [];
    private _polWas = "";
    private _initWas = false;
    private _a1 = false;
    private _a2 = false;
    private _a3 = false;
    private _a4 = false;
    private _a2n = true;
    private _trustWas = [];
    private _codeMap = createHashMap;
    private _ck = "";
    private _parts = [];
    private _m = createHashMap;
    private _rows = [];
    private _row = [];
    private _diagWas = false;
    private _d1 = false;
    private _d2 = false;
    private _ref = [];
    private _iL = -1;
    private _n = 0;
    private _offWas = [];
    private _t1 = false;
    private _t2 = false;
    private _t3 = false;
    private _inOff = false;
    private _off = [];
    private _eemMod = "";
    private _mods = [];
    private _w1 = "";
    private _w2 = "";
    private _rec = createHashMap;
    private _prob = [];
    private _rm2 = false;
    private _e = objNull;
    private _sc0 = 0;
    private _sc1 = 0;
    private _sc2 = 0;
    private _sc3 = 0;
    private _nr = 0;
    private _onWas = false;
    private _hidWas = [];
    private _b1 = "";
    private _b2 = false;
    private _mode = "";
    private _iso = 0;
    private _oRec = [];
    private _nRec = [];
    private _u1 = [];
    private _u2 = [];
    private _exeTxt = "";
    private _k1 = false;
    private _k2 = false;
    private _k3 = false;
    private _k4 = false;
    private _k5 = false;
    private _k6 = false;
    private _k7 = false;
    private _k8 = false;
    private _kOne = "";
    private _ky = createHashMap;
    private _kIn = createHashMap;
    private _kSh = createHashMap;
    private _cbaOn = false;
    private _hw = [];
    private _cx = [];
    private _cy = [];
    private _setK = "";
    private _orig = [];
    private _cur = false;
    private _after = [];
    private _attrA = [];
    private _attrB = [];
    private _modName = "";
    private _u221 = "";
    private _w221 = false;
    private _a221 = [];

    // The sheets in use, rescanned (AT203 and AT204 add a test sheet to this map).
    _sheets = [true] call EEM_fnc_compatScan;
    diag_log text format ["[EEM-AT] compat sheets in use: %1", keys _sheets];

    // AT201: an attribute with typeName NUMBER/BOOL is data, never code (Object Scaler's scale
    // uses a code editor control with typeName NUMBER).
    _spec = ["Object", "Land_HelipadEmpty_F"] call EEM_fnc_attrSpec;
    _typed = _spec select { ((_x param [2, ""]) != "") };
    if ((count _typed) == 0) then {
        ["AT201.typedNotCode", false, "no attribute with typeName NUMBER or BOOL in this game", "no typed Object attribute loaded"] call EEM_fnc_atCheck;
    } else {
        _ok = (({(_x select 1) isEqualTo true} count _typed) == 0);
        ["AT201.typedNotCode", _ok, format ["%1 typed attribute(s), none under the code gate; first %2", count _typed, _typed select 0]] call EEM_fnc_atCheck;
    };

    // AT202: shape rules, both directions, on test entries put in the tables and removed after.
    _rm = missionNamespace getVariable ["EEM_compatRuleMap", createHashMap];
    _nm = missionNamespace getVariable ["EEM_compatNeverMap", createHashMap];
    _rm set ["mission|eem_atsec.numlist", ["numlist", "x", "EEM_AT"]];
    _rm set ["mission|eem_atsec.idlist", ["idlist", "", "EEM_AT"]];
    _rm set ["object|eem_atnum", ["number", "", "EEM_AT"]];
    _nm set ["mission|eem_atsec.never", "EEM_AT"];
    _r1 = ["Mission", "EEM_atSec.numlist", "x[[1,-2.5e3],[4]]"] call EEM_fnc_compatRule;
    _r2 = ["Mission", "EEM_atSec.numlist", "x[[1]];hint 1"] call EEM_fnc_compatRule;
    _r3 = ["Mission", "EEM_atSec.idlist", "12-345-"] call EEM_fnc_compatRule;
    _r4 = ["Mission", "EEM_atSec.idlist", "12-call"] call EEM_fnc_compatRule;
    _r5 = ["Object", "EEM_atNum", "1;hint 1"] call EEM_fnc_compatRule;
    _ok = (_r1 == "") && {_r2 != ""} && {_r3 == ""} && {_r4 != ""} && {_r5 != ""} && {(["Object", "EEM_atNum", 2] call EEM_fnc_compatRule) == ""} && {((["Mission", "EEM_atSec.never", "1"] call EEM_fnc_compatRule) find "never sent") == 0};
    _rm deleteAt "mission|eem_atsec.numlist";
    _rm deleteAt "mission|eem_atsec.idlist";
    _rm deleteAt "object|eem_atnum";
    _nm deleteAt "mission|eem_atsec.never";
    ["AT202.compatRule", _ok, format ["numlist ok=%1 code=%2 | idlist ok=%3 code=%4 | number from text=%5", _r1, _r2, _r3, _r4, _r5]] call EEM_fnc_atCheck;

    // AT203: compatCall refuses a non-identifier and an undefined function, calls a defined one.
    // Every key of a real record (fn_compatScan): a pump tick or the mod list may read it meanwhile.
    _sheets set ["eem_at", createHashMapFromArray [
        ["target", "EEM_AT"], ["class", "EEM_AT"], ["root", "CfgEEMCompat"], ["source", "bridge"], ["name", "EEM autotest"],
        ["workshopId", ""], ["url", ""], ["role", "editor"], ["attributes", []], ["refresh", []], ["neverSend", []], ["rules", []],
        ["missionWatch", []], ["bridgeExport", ""], ["bridgeImport", ""], ["bridgeMax", 1000], ["bridgeInterval", 60],
        ["id", "eem_at"], ["version", ""], ["addon", ""], ["enabled", true], ["functions", []], ["carriesCode", false], ["reviewed", true], ["problems", []], ["present", true], ["others", []]
    ]];
    missionNamespace setVariable ["EEM_atCompatProbe", { 40 + (_this select 0) }];
    _c1 = ["EEM_AT", "call compile", [], "autotest"] call EEM_fnc_compatCall;
    _c2 = ["EEM_AT", "EEM_atCompatNoSuchFunction", [], "autotest"] call EEM_fnc_compatCall;
    _c3 = ["EEM_AT", "EEM_atCompatProbe", [2], "autotest"] call EEM_fnc_compatCall;
    missionNamespace setVariable ["EEM_atCompatProbe", nil];
    _ok = ((_c1 select 0) isEqualTo false) && {((_c2 select 0) isEqualTo false)} && {((_c3 select 0) isEqualTo true)} && {((_c3 select 1) isEqualTo 42)};
    ["AT203.compatCall", _ok, format ["bad name %1, missing %2, defined %3", _c1 select 0, _c2 select 0, _c3]] call EEM_fnc_atCheck;

    // AT204: the policy. A test sheet with an unreviewed function, then a reviewed one.
    _polWas = missionNamespace getVariable ["EEM_compatCode", "reviewed"];
    (_sheets get "eem_at") set ["carriesCode", true];
    (_sheets get "eem_at") set ["reviewed", false];
    missionNamespace setVariable ["EEM_compatCode", "reviewed"];
    _a1 = ["EEM_AT"] call EEM_fnc_compatAllowed;
    missionNamespace setVariable ["EEM_compatCode", "all"];
    // "all" is the host's word for the session; unreviewed code also needs this PC's yes (fn_addonTrust).
    _trustWas = +(profileNamespace getVariable ["EEM_compatTrusted", []]);
    ["set", (_sheets get "eem_at"), false] call EEM_fnc_addonTrust;
    _a2n = ["EEM_AT"] call EEM_fnc_compatAllowed;
    ["set", (_sheets get "eem_at"), true] call EEM_fnc_addonTrust;
    _a2 = ["EEM_AT"] call EEM_fnc_compatAllowed;
    profileNamespace setVariable ["EEM_compatTrusted", _trustWas];
    saveProfileNamespace;
    (_sheets get "eem_at") set ["reviewed", true];
    missionNamespace setVariable ["EEM_compatCode", "off"];
    _a3 = ["EEM_AT"] call EEM_fnc_compatAllowed;
    missionNamespace setVariable ["EEM_compatCode", "reviewed"];
    _a4 = ["EEM_AT"] call EEM_fnc_compatAllowed;
    missionNamespace setVariable ["EEM_compatCode", _polWas];
    _sheets deleteAt "eem_at";
    _ok = (!_a1) && {!_a2n} && {_a2} && {!_a3} && {_a4} && {!(["EEM_AT"] call EEM_fnc_compatAllowed)};
    ["AT204.compatPolicy", _ok, format ["unreviewed: reviewed=%1 all without this PC's yes=%5 all with it=%2 | reviewed: off=%3 reviewed=%4", _a1, _a2, _a3, _a4, _a2n]] call EEM_fnc_atCheck;

    // AT205: the bridge key base and a key no sheet claims (kept by the session, ignored here).
    _ok = ((["base", "GF_Deformer"] call EEM_fnc_compatBridge) == "gf-deformer") && {((["recv", "eem-at-nobody|0", "x"] call EEM_fnc_compatBridge) isEqualTo false)} && {((["state"] call EEM_fnc_compatBridge) isEqualType createHashMap)};
    ["AT205.compatBridgeKeys", _ok, format ["base=%1", ["base", "GF_Deformer"] call EEM_fnc_compatBridge]] call EEM_fnc_atCheck;

    // AT206: a mission attribute with a code editor control is refused as text while code is off,
    // whatever its name (3den Enhanced's ENH_MissionEventHandlers_* have no code word in the name).
    call EEM_fnc_missionAttrList;
    _codeMap = missionNamespace getVariable ["EEM_missionCodeAttrs", createHashMap];
    if ((count _codeMap) == 0) then {
        ["AT206.missionCodeGate", false, "no mission attribute with a code control in this game", "no code mission attribute loaded"] call EEM_fnc_atCheck;
    } else {
        _ck = (keys _codeMap) select 0;
        _parts = _ck splitString ".";
        _initWas = missionNamespace getVariable ["EEM_allowInit", false];
        missionNamespace setVariable ["EEM_allowInit", false];
        _ok = !([(_parts select 1), "hint 1", (_parts select 0)] call EEM_fnc_attrAllowed);
        missionNamespace setVariable ["EEM_allowInit", _initWas];
        ["AT206.missionCodeGate", _ok, format ["%1 code attribute(s); %2 refused as text with code off", count _codeMap, _ck]] call EEM_fnc_atCheck;
    };

    // AT207: engine-native names come first in a soldier's spec, so a mod with many attributes
    // cannot push unitLoadout past the cap (the 3den Enhanced loadout report).
    _spec = ["Object", "B_Soldier_F"] call EEM_fnc_attrSpec;
    _iL = -1;
    { if ((_x select 0) == "unitLoadout") then { _iL = _forEachIndex; }; } forEach _spec;
    ["AT207.loadoutFirst", (_iL >= 0) && {_iL < 5}, format ["unitLoadout at %1 of %2", _iL, count _spec]] call EEM_fnc_atCheck;

    // AT208: the host policy request, dry run (nothing sent), and a refused value.
    _m = ["all", true] call EEM_fnc_compatPolicySet;
    _ok = (_m isEqualType createHashMap) && {((_m get "kind") == "lobby.settings")} && {(((_m get "settings") get "compatCode") == "all")} && {((["bogus", true] call EEM_fnc_compatPolicySet) isEqualTo false)};
    ["AT208.compatPolicySetDry", _ok, "lobby.settings compatCode=all built, 'bogus' refused"] call EEM_fnc_atCheck;

    // AT209: the mod list for the dock.
    _rows = call EEM_fnc_compatList;
    _ok = (_rows isEqualType []) && {((uiNamespace getVariable ["EEM_compatMods", []]) isEqualTo _rows)} && {(({!((_x get "status") in ["auto", "sheet", "bridge", "unsupported"])} count _rows) == 0)};
    ["AT209.compatList", _ok, format ["%1 Eden mod(s): %2", count _rows, _rows apply { [(_x get "addon"), (_x get "status"), (_x get "source")] }]] call EEM_fnc_atCheck;

    // AT210: the diagnostic switch.
    _diagWas = missionNamespace getVariable ["EEM_compatDiag", false];
    _d1 = [true] call EEM_fnc_compatDiag;
    _d2 = [false] call EEM_fnc_compatDiag;
    [_diagWas] call EEM_fnc_compatDiag;
    ["AT210.compatDiag", (_d1 isEqualTo true) && {(_d2 isEqualTo false)}, format ["on=%1 off=%2, put back to %3", _d1, _d2, _diagWas]] call EEM_fnc_atCheck;

    // AT211: Multiplayer Object Scaler: sheet in use, the three refresh calls registered (EEM's own
    // scale first, defined from the start; the mod's two, defined once CBA's preInit has run).
    if (!(isClass (configFile >> "CfgPatches" >> "PHEN_MP_ObjectScaler"))) then {
        ["AT211.objectScalerSheet", false, "PHEN_MP_ObjectScaler not loaded", "Multiplayer Object Scaler (3591015353) not loaded"] call EEM_fnc_atCheck;
    } else {
        _ref = (missionNamespace getVariable ["EEM_compatRefreshMap", createHashMap]) getOrDefault ["object|phen_mp_objectscale", []];
        _row = _rows select { (_x get "addon") == "PHEN_MP_ObjectScaler" };
        _ok = ((count _ref) == 3) && {(((_ref select 0) param [1, ""]) == "EEM_addon_mp_object_scaler_fnc_scale")} && {((missionNamespace getVariable ["EEM_addon_mp_object_scaler_fnc_scale", 0]) isEqualType {})} && {((missionNamespace getVariable ["PHEN_MP_ObjectScaler_fnc_ApplyScale", 0]) isEqualType {})} && {((missionNamespace getVariable ["PHEN_MP_ObjectScaler_fnc_Rescale3DEN", 0]) isEqualType {})} && {((count _row) == 1)} && {(((_row select 0) get "reviewed") isEqualTo true)};
        ["AT211.objectScalerSheet", _ok, format ["refresh=%1 row=%2", _ref, _row]] call EEM_fnc_atCheck;
    };

    // AT212: Deformer: the height map never travels as an attribute, its rules keep code out.
    if (!(isClass (configFile >> "CfgPatches" >> "GF_Deformer"))) then {
        ["AT212.deformerRules", false, "GF_Deformer not loaded", "Deformer (2822758266) not loaded"] call EEM_fnc_atCheck;
    } else {
        _r1 = ["Mission", "GF_deformMission.GF_deformString", "x[[1,2,3]]"] call EEM_fnc_compatRule;
        _r2 = ["Mission", "GF_deformMission.GF_deformString", "x[];hint 1"] call EEM_fnc_compatRule;
        _r3 = ["Mission", "GF_deformMission.GF_deformObjects", "123-456-"] call EEM_fnc_compatRule;
        _r4 = ["Mission", "GF_deformMission.GF_deformObjects", "1];hint 1;["] call EEM_fnc_compatRule;
        _ok = ((_r1 find "never sent") == 0) && {((_r2 find "never sent") < 0)} && {_r2 != ""} && {_r3 == ""} && {_r4 != ""};
        ["AT212.deformerRules", _ok, format ["map=%1 | map with code=%2 | ids=%3 | ids with code=%4", _r1, _r2, _r3, _r4]] call EEM_fnc_atCheck;
    };

    // AT213: 3den Enhanced: sheet in use as editor-only.
    if (!(isClass (configFile >> "CfgPatches" >> "3denEnhanced"))) then {
        ["AT213.enhancedSheet", false, "3denEnhanced not loaded", "3den Enhanced (623475643) not loaded"] call EEM_fnc_atCheck;
    } else {
        _row = _rows select { (_x get "addon") == "3denEnhanced" };
        _ok = ((count _row) == 1) && {(((_row select 0) get "role") == "editor")} && {(((_row select 0) get "source") != "")};
        ["AT213.enhancedSheet", _ok, format ["row=%1", _row]] call EEM_fnc_atCheck;
    };

    // AT214: the loadout watch (what an arsenal's setUnitLoadout + save3DENInventory leaves, with no
    // history event) sees a selected soldier's new loadout once, arms the capture, and ignores an
    // unchanged one. In one frame so the frame pump's own watch cannot take the change first;
    // the selection and every variable are put back.
    _row = [];
    isNil {
        private _sv214 = [];
        { _sv214 pushBack [_x, missionNamespace getVariable _x]; } forEach ["EEM_joined", "EEM_loadoutWatchAt", "EEM_loadoutSig", "EEM_captureTimer", "EEM_loadoutWatchArms"];
        private _sel214 = get3DENSelected "object";
        private _u214 = create3DENEntity ["Object", "B_Soldier_F", [202] call EEM_fnc_atPos];
        if (!isNull _u214) then {
            missionNamespace setVariable ["EEM_joined", true];
            missionNamespace setVariable ["EEM_loadoutSig", nil];
            missionNamespace setVariable ["EEM_captureTimer", -1];
            set3DENSelected [_u214];
            missionNamespace setVariable ["EEM_loadoutWatchAt", -10];
            private _a214 = call EEM_fnc_loadoutWatch;
            private _ld214 = getUnitLoadout _u214;
            _ld214 set [6, "H_Cap_red"];
            _u214 setUnitLoadout _ld214;
            save3DENInventory [_u214];
            missionNamespace setVariable ["EEM_loadoutWatchAt", -10];
            private _b214 = call EEM_fnc_loadoutWatch;
            private _armed214 = (missionNamespace getVariable ["EEM_captureTimer", -1]) > 0;
            missionNamespace setVariable ["EEM_loadoutWatchAt", -10];
            private _c214 = call EEM_fnc_loadoutWatch;
            _row = [_a214, _b214, _armed214, _c214];
            delete3DENEntities [_u214];
        };
        if (isNil "_sel214") then { _sel214 = []; };
        set3DENSelected _sel214;
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _sv214;
    };
    if ((count _row) == 0) then {
        ["AT214.loadoutWatch", false, "create3DENEntity returned nothing", "no test soldier could be created"] call EEM_fnc_atCheck;
    } else {
        ["AT214.loadoutWatch", _row isEqualTo [0, 1, true, 0], format ["first look / after the change / capture armed / unchanged = %1", _row]] call EEM_fnc_atCheck;
    };

    // AT215: the per-addon switch: a test id off then on, a bad id refused; the profile is put back.
    _offWas = profileNamespace getVariable ["EEM_compatOff", []];
    _t1 = ["eem_at_dummy", false] call EEM_fnc_compatAddonSet;
    _inOff = "eem_at_dummy" in (profileNamespace getVariable ["EEM_compatOff", []]);
    _t2 = ["eem_at_dummy", true] call EEM_fnc_compatAddonSet;
    _t3 = ["bad id;", false] call EEM_fnc_compatAddonSet;
    _ok = (_t1 isEqualTo true) && {_inOff} && {(_t2 isEqualTo true)} && {(_t3 isEqualTo false)} && {!("eem_at_dummy" in (profileNamespace getVariable ["EEM_compatOff", []]))};
    profileNamespace setVariable ["EEM_compatOff", _offWas];
    saveProfileNamespace;
    [true] call EEM_fnc_compatScan;
    call EEM_fnc_compatList;
    ["AT215.compatAddonSwitch", _ok, format ["off=%1 listed=%2 on=%3 bad id=%4", _t1, _inOff, _t2, _t3]] call EEM_fnc_atCheck;

    // AT217: the official addons are recognised as EEM's own (configSourceMod rule of fn_compatScan).
    _off = [];
    { if (((toLower (_y get "addon")) find "eem_addon_") == 0) then { _off pushBack [(_y get "id"), (_y get "source"), (_y get "problems")]; }; } forEach ([true] call EEM_fnc_compatScan);
    _eemMod = configSourceMod (configFile >> "CfgPatches" >> "EEM");
    _mods = ["EEM_addon_3den_enhanced", "EEM_addon_deformer", "EEM_addon_mp_object_scaler"] apply { [_x, isClass (configFile >> "CfgPatches" >> _x), configSourceMod (configFile >> "CfgPatches" >> _x)] };
    if ((count _off) == 0) then {
        ["AT217.officialSource", false, format ["EEM mod=%1 addons=%2", _eemMod, _mods], "no official addon in use (no target mod loaded)"] call EEM_fnc_atCheck;
    } else {
        _ok = ({(_x select 1) != "official"} count _off) == 0;
        ["AT217.officialSource", _ok, format ["EEM mod=%1 addons=%2 in use=%3", _eemMod, _mods, _off]] call EEM_fnc_atCheck;
    };

    // AT218: the "code" shape: refused while allow init code is off, accepted when it is on.
    _rm = missionNamespace getVariable ["EEM_compatRuleMap", createHashMap];
    _rm set ["object|eem_atcode", ["code", "", "EEM_AT"]];
    _initWas = missionNamespace getVariable ["EEM_allowInit", false];
    missionNamespace setVariable ["EEM_allowInit", false];
    _w1 = ["Object", "EEM_atCode", "hint 1"] call EEM_fnc_compatRule;
    missionNamespace setVariable ["EEM_allowInit", true];
    _w2 = ["Object", "EEM_atCode", "hint 1"] call EEM_fnc_compatRule;
    missionNamespace setVariable ["EEM_allowInit", _initWas];
    _rm deleteAt "object|eem_atcode";
    ["AT218.codeRule", (_w1 != "") && {_w2 == ""}, format ["code off: '%1' | code on: '%2'", _w1, _w2]] call EEM_fnc_atCheck;

    // AT219: 3den Enhanced: the three attributes that compile their value are under the code rule,
    // and every name the sheet uses is an Eden attribute of this game (no drift).
    if (!(isClass (configFile >> "CfgPatches" >> "3denEnhanced"))) then {
        ["AT219.enhancedRules", false, "3denEnhanced not loaded", "3den Enhanced (623475643) not loaded"] call EEM_fnc_atCheck;
    } else {
        _rm = missionNamespace getVariable ["EEM_compatRuleMap", createHashMap];
        _ok = ((((_rm getOrDefault ["object|enh_holdaction", []]) param [0, ""]) == "code") && {(((_rm getOrDefault ["mission|scenario.enh_airdrop", []]) param [0, ""]) == "code")} && {(((_rm getOrDefault ["mission|scenario.enh_spr", []]) param [0, ""]) == "code")});
        _prob = [];
        { if ((_y get "target") == "3denEnhanced") then { _prob = (_y get "problems") select { (_x find "not an Eden attribute") >= 0 }; }; } forEach ([] call EEM_fnc_compatScan);
        // Object Scaler's remover PBO deletes ENH_ObjectScaling when both mods are loaded.
        _rm2 = isClass (configFile >> "CfgPatches" >> "PHEN_MP_ObjectScaler_Remove_ObjectObjectScale");
        if (_rm2) then { _prob = _prob select { (_x find "ENH_objectScaling") < 0 }; };
        ["AT219.enhancedRules", _ok && {(count _prob) == 0}, format ["code rules=%1 drift=%2 (scale remover loaded: %3)", _ok, _prob, _rm2]] call EEM_fnc_atCheck;
    };

    // AT220: 3den Enhanced's scale refresh sets the scale of an Eden object, and refuses junk.
    _e = create3DENEntity ["Object", "Land_CncBarrier_F", [200] call EEM_fnc_atPos];
    if (isNil "_e") then { _e = objNull; };
    if (isNull _e) then {
        ["AT220.enhancedScale", false, "create3DENEntity returned nothing", "no Eden object could be created"] call EEM_fnc_atCheck;
    } else {
        _b2 = [_e, 1.5] call EEM_addon_3den_enhanced_fnc_scale;
        _sc1 = getObjectScale _e;
        _ok = (_b2 isEqualTo true) && {(abs (_sc1 - 1.5)) < 0.01} && {(([_e, "x"] call EEM_addon_3den_enhanced_fnc_scale) isEqualTo false)} && {(([_e, 0] call EEM_addon_3den_enhanced_fnc_scale) isEqualTo false)};
        _e setObjectScale 1;
        ["AT220.enhancedScale", _ok, format ["set=%1 scale=%2", _b2, _sc1]] call EEM_fnc_atCheck;
    };

    // AT221: Multiplayer Object Scaler, measured on the same object. a: a remote write through
    // genWrite (set3DENAttribute, whose expression calls the mod, then the sheet's refreshes) gives
    // the object that scale; EEM's own scale function alone sets it too, as it must before CBA's
    // preInit defines the mod's functions. b: the scale survives a rotation and a position write
    // as EEM applies a remote transform.
    if (!(isClass (configFile >> "CfgPatches" >> "PHEN_MP_ObjectScaler"))) then {
        ["AT221a.objectScalerRefresh", false, "PHEN_MP_ObjectScaler not loaded", "Multiplayer Object Scaler (3591015353) not loaded"] call EEM_fnc_atCheck;
        ["AT221b.objectScalerTransform", false, "PHEN_MP_ObjectScaler not loaded", "Multiplayer Object Scaler (3591015353) not loaded"] call EEM_fnc_atCheck;
    } else {
        if (isNull _e) then {
            ["AT221a.objectScalerRefresh", false, "no object", "no Eden object could be created"] call EEM_fnc_atCheck;
            ["AT221b.objectScalerTransform", false, "no object", "no Eden object could be created"] call EEM_fnc_atCheck;
        } else {
            _e setObjectScale 1;
            _b2 = [_e, 3] call EEM_addon_mp_object_scaler_fnc_scale;
            _sc0 = getObjectScale _e;
            _e setObjectScale 1;
            _u221 = call EEM_fnc_newUuid;
            [_u221, get3DENEntityID _e] call EEM_fnc_registerEntity;
            _w221 = [_u221, _e, "Object", "PHEN_MP_ObjectScale", 2] call EEM_fnc_genWrite;
            _sc1 = getObjectScale _e;
            _a221 = [_e, "PHEN_MP_ObjectScale", []] call EEM_fnc_attrOr;
            ["AT221a.objectScalerRefresh", (_b2 isEqualTo true) && {((abs (_sc0 - 3)) < 0.01)} && {(_w221 isEqualTo true)} && {((abs (_sc1 - 2)) < 0.01)} && {(_a221 isEqualTo 2)}, format ["EEM scale alone %1 -> %2; genWrite %3 -> scale %4, attribute reads %5", _b2, _sc0, _w221, _sc1, _a221]] call EEM_fnc_atCheck;
            _e set3DENAttribute ["rotation", [0, 0, 45]];
            _sc2 = getObjectScale _e;
            _e set3DENAttribute ["position", ([201] call EEM_fnc_atPos)];
            _sc3 = getObjectScale _e;
            // What fn_applyTransform and fn_applyCreate run after a remote position or rotation.
            _nr = ["entity", "", _e] call EEM_fnc_compatRefresh;
            _sc0 = getObjectScale _e;
            ["AT221b.objectScalerTransform", ((abs (_sc0 - 2)) < 0.01), format ["raw writes: after rotation %1, after position %2; after the post-transform refresh (%3 call(s)) %4", _sc2, _sc3, _nr, _sc0]] call EEM_fnc_atCheck;
        };
    };
    if (!isNull _e) then { delete3DENEntities [_e]; };
    if (_u221 != "") then { [_u221] call EEM_fnc_forgetEntity; };

    // AT222: Deformer import: waits while the toolbar is open, refuses code, and the object list
    // refresh accepts an empty list. Nothing is applied: every call exits before Deformer runs.
    if (!(isClass (configFile >> "CfgPatches" >> "GF_Deformer"))) then {
        ["AT222.deformerImport", false, "GF_Deformer not loaded", "Deformer (2822758266) not loaded"] call EEM_fnc_atCheck;
    } else {
        _onWas = uiNamespace getVariable ["GF_deformON", false];
        uiNamespace setVariable ["GF_deformON", true];
        _b1 = ["x[]"] call EEM_addon_deformer_fnc_import;
        uiNamespace setVariable ["GF_deformON", _onWas];
        _w1 = ["x[[1,2,3]];hint 1"] call EEM_addon_deformer_fnc_import;
        _hidWas = uiNamespace getVariable ["EEM_addonDeformerHidden", []];
        _b2 = true;
        if ((count (_hidWas param [1, []])) == 0) then { _b2 = [""] call EEM_addon_deformer_fnc_objects; };
        _ok = (_b1 == "busy") && {!(_w1 in ["ok", "busy"])} && {_b2 isEqualTo true};
        ["AT222.deformerImport", _ok, format ["toolbar open: %1 | code: %2 | empty object list: %3", _b1, _w1, _b2]] call EEM_fnc_atCheck;
    };

    // AT223: bridge assembly on a test sheet: a chunk, then its header, gives one import of the
    // whole; the same header again imports nothing. Sheet, transfer state and probes are removed.
    _sheets = [] call EEM_fnc_compatScan;
    _sheets set ["eem_atbr", createHashMapFromArray [
        ["target", "EEM_ATBR"], ["class", "EEM_ATBR"], ["root", "CfgEEMCompat"], ["source", "bridge"], ["name", "EEM autotest bridge"],
        ["workshopId", ""], ["url", ""], ["role", "content"], ["attributes", []], ["refresh", []], ["neverSend", []], ["rules", []],
        ["missionWatch", []], ["bridgeExport", "EEM_atBrExport"], ["bridgeImport", "EEM_atBrImport"], ["bridgeMax", 1000], ["bridgeInterval", 60],
        ["id", "eem_atbr"], ["version", ""], ["addon", ""], ["enabled", true], ["functions", []], ["carriesCode", true], ["reviewed", true], ["problems", []], ["present", true], ["others", []]
    ]];
    _polWas = missionNamespace getVariable ["EEM_compatCode", "reviewed"];
    missionNamespace setVariable ["EEM_compatCode", "reviewed"];
    missionNamespace setVariable ["EEM_atBrGot", []];
    missionNamespace setVariable ["EEM_atBrExport", { "" }];
    missionNamespace setVariable ["EEM_atBrImport", { (missionNamespace getVariable ["EEM_atBrGot", []]) pushBack (_this select 0); "ok" }];
    ["recv", "eem-atbr|0", "shello"] call EEM_fnc_compatBridge;
    _b2 = ["recv", "eem-atbr|h", [1, (hashValue "shello"), 1, 6, [(hashValue "shello")]]] call EEM_fnc_compatBridge;
    _a1 = ["recv", "eem-atbr|h", [1, (hashValue "shello"), 1, 6, [(hashValue "shello")]]] call EEM_fnc_compatBridge;
    _parts = + (missionNamespace getVariable ["EEM_atBrGot", []]);
    _sheets deleteAt "eem_atbr";
    (missionNamespace getVariable ["EEM_compatBridgeSt", createHashMap]) deleteAt "EEM_ATBR";
    (missionNamespace getVariable ["EEM_compatBridgeSeen", createHashMap]) deleteAt ((missionNamespace getVariable ["EEM_sessionId", ""]) + "|eem_atbr");
    { missionNamespace setVariable [_x, nil]; } forEach ["EEM_atBrGot", "EEM_atBrExport", "EEM_atBrImport"];
    missionNamespace setVariable ["EEM_compatCode", _polWas];
    _ok = (_b2 isEqualTo true) && {(_a1 isEqualTo false)} && {(_parts isEqualTo ["hello"])};
    ["AT223.compatBridgeAssembly", _ok, format ["header imported=%1, again=%2, import got %3", _b2, _a1, _parts]] call EEM_fnc_atCheck;

    // AT224: calls into mod code are isolated: a non-private assignment to a name the reviewed
    // mods assign (here _mode, from Deformer) stops at EEM_compatIsolate; a name outside that list
    // still reaches the caller (the SQF rule the isolation relies on, measured both ways).
    _mode = "kept";
    missionNamespace setVariable ["EEM_atLeak", nil];
    _iso = missionNamespace getVariable ["EEM_compatIsolate", nil];
    if (isNil "_iso") then { [] call EEM_fnc_compatReviewed; _iso = missionNamespace getVariable ["EEM_compatIsolate", {}]; };
    _r1 = [[7], { _mode = "clobbered"; _w1 = "leaked"; (_this select 0) + 1 }] call _iso;
    _ok = (_mode == "kept") && {(_r1 isEqualTo 8)};
    ["AT224.compatIsolate", _ok, format ["listed name after the call: %1, result %2; unlisted name: %3", _mode, _r1, _w1]] call EEM_fnc_atCheck;

    // AT225: a diary <execute> link is code in any attribute: refused while allow init code is off.
    _exeTxt = "See <EXECUTE expression='hint 1'>here</execute>";
    _initWas = missionNamespace getVariable ["EEM_allowInit", false];
    missionNamespace setVariable ["EEM_allowInit", false];
    _w1 = ["Mission", "Scenario.EEM_atBriefing", _exeTxt] call EEM_fnc_compatRule;
    _a1 = ["ENH_Briefing_BLUFOR_Situation", _exeTxt, "Scenario"] call EEM_fnc_attrAllowed;
    _a2 = ["description", _exeTxt] call EEM_fnc_attrAllowed;
    _a3 = ["description", "plain text"] call EEM_fnc_attrAllowed;
    missionNamespace setVariable ["EEM_allowInit", true];
    _w2 = ["Mission", "Scenario.EEM_atBriefing", _exeTxt] call EEM_fnc_compatRule;
    missionNamespace setVariable ["EEM_allowInit", _initWas];
    _ok = (_w1 != "") && {!_a1} && {!_a2} && {_a3} && {_w2 == ""};
    ["AT225.executeLinkGate", _ok, format ["code off: rule '%1', mission %2, entity %3, plain %4 | code on: rule '%5'", _w1, _a1, _a2, _a3, _w2]] call EEM_fnc_atCheck;

    // AT226: a position change under 1 mm is no transform op, and it adds up until one is sent.
    _oRec = ["eem-at-u", "h0", [[100, 200, 0], [0, 0, 0], "Land_CncBarrier_F", "", "", ""], objNull, 0];
    _nRec = ["eem-at-u", "h1", [[100, 200, 0.00001], [0, 0, 0], "Land_CncBarrier_F", "", "", ""], objNull, 0];
    _u1 = ["t", _oRec, _nRec] call EEM_fnc_makeUpdateOps;
    _c1 = (_nRec select 2) select 0;
    _nRec = ["eem-at-u", "h2", [[100, 200, 0.002], [0, 0, 0], "Land_CncBarrier_F", "", "", ""], objNull, 0];
    _u2 = ["t", _oRec, _nRec] call EEM_fnc_makeUpdateOps;
    _ok = ((count _u1) == 0) && {(_c1 isEqualTo [100, 200, 0])} && {((count _u2) == 1)} && {(((_u2 select 0) get "type") == "entity.transform")};
    ["AT226.subMillimetreMove", _ok, format ["1e-5 m: %1 op(s), record kept at %2 | 2 mm: %3 op(s)", count _u1, _c1, count _u2]] call EEM_fnc_atCheck;

    // AT227: keyed bridge, receive side, on a test sheet (no mod needed): a "k|" key is decoded
    // ("-" back to "_", lower case) and queued for import, "" removes it from the shared keys, and a
    // chunk key, a key that is not a name and a value that is not "" or "a" + one plain value are
    // refused.
    _sheets = [] call EEM_fnc_compatScan;
    _sheets set ["eem_atky", createHashMapFromArray [
        ["target", "EEM_ATKY"], ["class", "EEM_ATKY"], ["root", "CfgEEMCompat"], ["source", "bridge"], ["name", "EEM autotest keyed bridge"],
        ["workshopId", ""], ["url", ""], ["role", "content"], ["attributes", []], ["refresh", []], ["neverSend", []], ["rules", []],
        ["missionWatch", []], ["bridgeExport", "EEM_atKyExport"], ["bridgeImport", "EEM_atKyImport"], ["bridgeMax", 20000], ["bridgeInterval", 60], ["bridgeKeyed", true],
        ["id", "eem_atky"], ["version", ""], ["addon", ""], ["enabled", true], ["functions", []], ["carriesCode", true], ["reviewed", true], ["problems", []], ["present", true], ["others", []]
    ]];
    _k1 = ["recv", "eem-atky|k|at-one", "a[[1,0]]"] call EEM_fnc_compatBridge;
    _ky = (missionNamespace getVariable ["EEM_compatBridgeSt", createHashMap]) getOrDefault ["EEM_ATKY", createHashMap];
    _kOne = (_ky getOrDefault ["kInbox", createHashMap]) getOrDefault ["at_one", ""];
    _k2 = ["recv", "eem-atky|k|at-one", ""] call EEM_fnc_compatBridge;
    _kSh = +(_ky getOrDefault ["kShared", createHashMap]);
    _k3 = ["recv", "eem-atky|0", "shello"] call EEM_fnc_compatBridge;
    _k4 = ["recv", "eem-atky|k|At One", "a[1]"] call EEM_fnc_compatBridge;
    _k5 = ["recv", "eem-atky|k|at-two", [1]] call EEM_fnc_compatBridge;
    _k6 = ["recv", "eem-atky|k|AT-Three", "a[2]"] call EEM_fnc_compatBridge;
    _kIn = +(_ky getOrDefault ["kInbox", createHashMap]);
    _k7 = ["recv", "eem-atky|k|at-four", "x1"] call EEM_fnc_compatBridge;
    _k8 = ["recv", "eem-atky|k|at-four", "a[1,2]"] call EEM_fnc_compatBridge;
    _sheets deleteAt "eem_atky";
    (missionNamespace getVariable ["EEM_compatBridgeSt", createHashMap]) deleteAt "EEM_ATKY";
    (missionNamespace getVariable ["EEM_compatBridgeSeen", createHashMap]) deleteAt ((missionNamespace getVariable ["EEM_sessionId", ""]) + "|eem_atky");
    _ok = (_k1 isEqualTo true) && {_kOne isEqualTo "a[[1,0]]"} && {_k2 isEqualTo true} && {!("at_one" in _kSh)} && {_k3 isEqualTo false} && {_k4 isEqualTo false} && {_k5 isEqualTo false};
    _ok = _ok && {_k6 isEqualTo true} && {"at_three" in _kIn} && {!("AT_Three" in _kIn)} && {_k7 isEqualTo false} && {_k8 isEqualTo false};
    ["AT227.keyedBridgeRecv", _ok, format ["key in=%1 (%2) | removal=%3 shared=%4 | chunk=%5 bad name=%6 not text=%7 | upper case=%8 inbox=%9", _k1, _kOne, _k2, _kSh, _k3, _k4, _k5, _k6, keys _kIn] + format [" | bad values: %1 %2", _k7, _k8]] call EEM_fnc_atCheck;

    // AT228-AT232: CBA_A3's official addon (addons/cba). Each SKIPs when CBA is not loaded.
    _cbaOn = (isClass (configFile >> "CfgPatches" >> "cba_settings")) && {!isNil "EEM_addon_cba_fnc_export"} && {!isNil "EEM_addon_cba_fnc_import"};
    _hw = uiNamespace getVariable ["EEM_addonCbaHeld", []];
    _polWas = missionNamespace getVariable ["EEM_compatCode", "reviewed"];
    _initWas = missionNamespace getVariable ["EEM_allowInit", false];

    // AT228: the export reads cba_settings_hash as a list of [setting, [value, priority]].
    if (!_cbaOn) then {
        ["AT228.cbaExport", false, "cba_settings or eem_addon_cba not loaded", "CBA_A3 (450814997) or its EEM addon not loaded"] call EEM_fnc_atCheck;
    } else {
        _cx = call EEM_addon_cba_fnc_export;
        _ok = (_cx isEqualType []) && {({!((_x isEqualType []) && {(count _x) >= 2} && {(_x select 0) isEqualType ""} && {(_x select 1) isEqualType []})} count _cx) == 0};
        _n = -1;
        if (_cx isEqualType []) then { _n = count _cx; };
        ["AT228.cbaExport", _ok, format ["%1 entr(y/ies): %2", _n, (str _cx) select [0, 300]]] call EEM_fnc_atCheck;
    };

    // AT229: with allow init code off, a text value of a setting that is not a list is code: the
    // import holds it without calling CBA, and the export then marks that setting "hold".
    if (!_cbaOn) then {
        ["AT229.cbaCodeHold", false, "cba_settings or eem_addon_cba not loaded", "CBA_A3 (450814997) or its EEM addon not loaded"] call EEM_fnc_atCheck;
    } else {
        missionNamespace setVariable ["EEM_allowInit", false];
        _b1 = [[["eem_at_cba_code", ["hint 1", 1]]]] call EEM_addon_cba_fnc_import;
        _cx = call EEM_addon_cba_fnc_export;
        missionNamespace setVariable ["EEM_allowInit", _initWas];
        _cy = [];
        if (_cx isEqualType []) then { _cy = _cx select { ((_x param [0, ""]) isEqualTo "eem_at_cba_code") }; };
        ((uiNamespace getVariable ["EEM_addonCbaHeld", [0, createHashMap]]) param [1, createHashMap]) deleteAt "eem_at_cba_code";
        _ok = (_b1 isEqualTo "ok") && {(count _cy) == 1} && {((_cy select 0) param [2, ""]) isEqualTo "hold"};
        ["AT229.cbaCodeHold", _ok, format ["import %1, export entry %2", _b1, _cy]] call EEM_fnc_atCheck;
    };

    // AT230: import goes through CBA's setter: a CHECKBOX setting flipped through the import reads
    // back from cba_settings_hash, then is put back. An unsaved Eden session may not keep the
    // attribute (AGENTS.md 4.9): then SKIP with what was read.
    if (!_cbaOn) then {
        ["AT230.cbaImportRoundTrip", false, "cba_settings or eem_addon_cba not loaded", "CBA_A3 (450814997) or its EEM addon not loaded"] call EEM_fnc_atCheck;
    } else {
        _setK = "";
        { if ((_setK == "") && {(((missionNamespace getVariable ["cba_settings_default", locationNull]) getVariable [_x, []]) param [2, ""]) isEqualTo "CHECKBOX"}) then { _setK = toLower _x; }; } forEach (missionNamespace getVariable ["cba_settings_allSettings", []]);
        if (_setK == "") then {
            ["AT230.cbaImportRoundTrip", false, "no CHECKBOX setting", "no CHECKBOX setting is registered"] call EEM_fnc_atCheck;
        } else {
            missionNamespace setVariable ["EEM_compatCode", "reviewed"];
            _cx = call EEM_addon_cba_fnc_export;
            _orig = [];
            if (_cx isEqualType []) then { { if ((_x select 0) isEqualTo _setK) then { _orig = [(_x select 1)]; }; } forEach _cx; };
            _cur = ((missionNamespace getVariable ["cba_settings_default", locationNull]) getVariable [_setK, []]) param [0, false];
            if ((count _orig) > 0) then { _cur = (_orig select 0) param [0, false]; };
            if (!(_cur isEqualType false)) then { _cur = false; };
            _b1 = [[[_setK, [!_cur, 1]]]] call EEM_addon_cba_fnc_import;
            _cx = call EEM_addon_cba_fnc_export;
            _after = [];
            if (_cx isEqualType []) then { { if ((_x select 0) isEqualTo _setK) then { _after = [(_x select 1)]; }; } forEach _cx; };
            if ((count _orig) == 0) then { _b2 = [[[_setK]]] call EEM_addon_cba_fnc_import; } else { _b2 = [[[_setK, (_orig select 0)]]] call EEM_addon_cba_fnc_import; };
            ((uiNamespace getVariable ["EEM_addonCbaHeld", [0, createHashMap]]) param [1, createHashMap]) deleteAt _setK;
            missionNamespace setVariable ["EEM_compatCode", _polWas];
            _ok = (_b1 isEqualTo "ok") && {_after isEqualTo [[!_cur, 1]]};
            if (_ok || {!(_b1 isEqualTo "ok")}) then {
                ["AT230.cbaImportRoundTrip", _ok, format ["%1: %2 -> import %3, hash entry %4, put back %5", _setK, _cur, _b1, _after, _b2]] call EEM_fnc_atCheck;
            } else {
                ["AT230.cbaImportRoundTrip", false, format ["%1: hash entry after import %2 (put back %3)", _setK, _after, _b2], "cba_settings_hash did not keep the write (unsaved Eden session, AGENTS.md 4.9)"] call EEM_fnc_atCheck;
            };
        };
    };

    // AT231: which attribute name an Eden CBA_ModulePatrol answers to for its timeout argument
    // (measured), and that name is code while allow init code is off. The module is deleted.
    if (!_cbaOn) then {
        ["AT231.cbaModuleArgs", false, "cba_settings or eem_addon_cba not loaded", "CBA_A3 (450814997) or its EEM addon not loaded"] call EEM_fnc_atCheck;
    } else {
        _e = create3DENEntity ["Logic", "CBA_ModulePatrol", [210] call EEM_fnc_atPos];
        if (isNil "_e") then { _e = objNull; };
        if (isNull _e) then {
            ["AT231.cbaModuleArgs", false, "create3DENEntity returned nothing", "no CBA_ModulePatrol could be created"] call EEM_fnc_atCheck;
        } else {
            _attrA = _e get3DENAttribute "CBA_ModulePatrol_timeout";
            _attrB = _e get3DENAttribute "timeout";
            delete3DENEntities [_e];
            _modName = "";
            if ((count _attrA) > 0) then { _modName = "CBA_ModulePatrol_timeout"; } else { if ((count _attrB) > 0) then { _modName = "timeout"; }; };
            missionNamespace setVariable ["EEM_allowInit", false];
            _w1 = ["Logic", "CBA_ModulePatrol_timeout", "[0, 0, 0] call {}"] call EEM_fnc_compatRule;
            missionNamespace setVariable ["EEM_allowInit", _initWas];
            _ok = (_modName == "CBA_ModulePatrol_timeout") && {_w1 != ""};
            ["AT231.cbaModuleArgs", _ok, format ["CBA_ModulePatrol_timeout=%1 timeout=%2 -> answers to '%3'; rule with code off: '%4'", _attrA, _attrB, _modName, _w1]] call EEM_fnc_atCheck;
        };
    };

    // AT232: cba_settings_hash and cba_settings_hasSettingsFile are never sent as attributes.
    if (!_cbaOn) then {
        ["AT232.cbaNeverSend", false, "cba_settings or eem_addon_cba not loaded", "CBA_A3 (450814997) or its EEM addon not loaded"] call EEM_fnc_atCheck;
    } else {
        _w1 = ["Mission", "Scenario.cba_settings_hash", "x"] call EEM_fnc_compatRule;
        _w2 = ["Mission", "Scenario.cba_settings_hasSettingsFile", true] call EEM_fnc_compatRule;
        _ok = ((_w1 find "never sent") == 0) && {(_w2 find "never sent") == 0};
        ["AT232.cbaNeverSend", _ok, format ["hash: '%1' | file flag: '%2'", _w1, _w2]] call EEM_fnc_atCheck;
    };
    if (!(_hw isEqualTo [])) then { uiNamespace setVariable ["EEM_addonCbaHeld", _hw]; };

    // AT233 - ops a placed unit costs: the create, plus one attribute op per key left out of it.
    // Measured with values at their config default sent (as before) and left out (fn_attrDefaults).
    // With 3den Enhanced loaded the "before" tail was about 75 ops per unit (2026-12-14). The
    // soldier is created and deleted in one unscheduled block, so capture never sees it.
    private _r233 = [];
    isNil {
        private _svSkip = missionNamespace getVariable ["EEM_genSkipDefaults", true];
        private _u233 = create3DENEntity ["Object", "B_Soldier_F", [203] call EEM_fnc_atPos];
        if (!isNull _u233) then {
            private _t233 = diag_tickTime;
            missionNamespace setVariable ["EEM_genSkipDefaults", false];
            [_u233, "Object", "B_Soldier_F", "at233-off"] call EEM_fnc_genForCreate;
            _r233 pushBack (missionNamespace getVariable ["EEM_genCreateLast", [0, 0, 0]]);
            missionNamespace setVariable ["EEM_genSkipDefaults", true];
            _t233 = diag_tickTime;
            [_u233, "Object", "B_Soldier_F", "at233-on"] call EEM_fnc_genForCreate;
            _r233 pushBack (missionNamespace getVariable ["EEM_genCreateLast", [0, 0, 0]]);
            _r233 pushBack ((diag_tickTime - _t233) * 1000);
            _r233 pushBack (count ([("Object"), "B_Soldier_F"] call EEM_fnc_attrDefaults));
            delete3DENEntities [_u233];
        };
        missionNamespace setVariable ["EEM_genSkipDefaults", _svSkip];
        { (missionNamespace getVariable ["EEM_genBase", createHashMap]) deleteAt _x; (missionNamespace getVariable ["EEM_genLeftOut", createHashMap]) deleteAt _x; } forEach ["at233-off", "at233-on"];
    };
    if ((count _r233) < 4) then {
        ["AT233.createOpsPerUnit", false, "create3DENEntity returned nothing", "no test soldier could be created"] call EEM_fnc_atCheck;
    } else {
        private _off233 = 1 + ((_r233 select 0) select 1);
        private _on233 = 1 + ((_r233 select 1) select 1);
        diag_log text format ["[EEM] AT233: one B_Soldier_F: before %1 op(s) (create %2 keys + %3 tail), after %4 op(s) (create %5 keys + %6 tail, %7 at default left out; %8 literal defaults known), %9 ms", _off233, (_r233 select 0) select 0, (_r233 select 0) select 1, _on233, (_r233 select 1) select 0, (_r233 select 1) select 1, (_r233 select 1) select 2, _r233 select 3, (_r233 select 2) toFixed 1];
        ["AT233.createOpsPerUnit", (_on233 <= _off233) && {((_r233 select 1) select 0) <= ((_r233 select 0) select 0)}, format ["ops before %1, after %2, %3 value(s) at default left out", _off233, _on233, (_r233 select 1) select 2]] call EEM_fnc_atCheck;
    };

    // AT234 - the burst after a placed unit, through fn_genCapture itself (the path of the two-PC
    // session of 2026-12-14: "genCapture: 74 attribute op(s) from 1 entities ... with no old value",
    // after each unit, script sharing on). With EEM_allowInit on, 3den Enhanced's ~73 code
    // attributes (default '') join the read, the create caps at 100 keys and the rest went out
    // one op each as the create's tail. Three readings of one soldier, ops for it only:
    //   a. creator, defaults sent (before): genForCreate then genCapture
    //   b. creator, defaults left out (after): same
    //   c. no genBase entry for it (what a receiver holds after applying a remote create): its
    //      first read must be adopted without an op, and a second pass must stay quiet.
    // Unscheduled, created and deleted in one block; capture state and the gate are put back.
    private _r234 = [];
    isNil {
        private _sv234 = [];
        { _sv234 pushBack [_x, missionNamespace getVariable _x]; } forEach ["EEM_allowInit", "EEM_genSkipDefaults", "EEM_captureTimer", "EEM_genCursor", "EEM_genSweepLeft", "EEM_genAdoptTries", "EEM_genDrops"];
        private _sel234 = get3DENSelected "object";
        private _u234 = create3DENEntity ["Object", "B_Soldier_F", [204] call EEM_fnc_atPos];
        if (!isNull _u234) then {
            missionNamespace setVariable ["EEM_allowInit", true];
            missionNamespace setVariable ["EEM_genSweepLeft", 0];
            private _k234 = str (get3DENEntityID _u234);
            private _rec234 = (call EEM_fnc_snapshotLocal) getOrDefault [_k234, []];
            private _base234 = missionNamespace getVariable ["EEM_baseline", createHashMap];
            missionNamespace setVariable ["EEM_baseline", _base234];
            private _gb234 = missionNamespace getVariable ["EEM_genBase", createHashMap];
            missionNamespace setVariable ["EEM_genBase", _gb234];
            private _lo234 = missionNamespace getVariable ["EEM_genLeftOut", createHashMap];
            missionNamespace setVariable ["EEM_genLeftOut", _lo234];
            if ((count _rec234) >= 5) then {
                private _uu = _rec234 select 0;
                _base234 set [_k234, _rec234];
                set3DENSelected [_u234];
                private _mine234 = { ({(_x getOrDefault ["entityId", ""]) isEqualTo _uu} count _this) };
                {
                    missionNamespace setVariable ["EEM_genSkipDefaults", _x];
                    _gb234 deleteAt _uu;
                    _lo234 deleteAt _uu;
                    [_u234, "Object", "B_Soldier_F", _uu] call EEM_fnc_genForCreate;
                    private _c234 = missionNamespace getVariable ["EEM_genCreateLast", [0, 0, 0]];
                    _r234 pushBack [_c234 select 0, (call EEM_fnc_genCapture) call _mine234];
                } forEach [false, true];
                _gb234 deleteAt _uu;
                _lo234 deleteAt _uu;
                _r234 pushBack ((call EEM_fnc_genCapture) call _mine234);
                _r234 pushBack ((call EEM_fnc_genCapture) call _mine234);
                _r234 pushBack (count ([_u234, "Object", "B_Soldier_F", false] call EEM_fnc_genRead));
                _base234 deleteAt _k234;
                _gb234 deleteAt _uu;
                _lo234 deleteAt _uu;
            };
            delete3DENEntities [_u234];
        };
        if (isNil "_sel234") then { _sel234 = []; };
        set3DENSelected _sel234;
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _sv234;
    };
    if ((count _r234) < 5) then {
        ["AT234.captureBurstPerUnit", false, "no test soldier, or snapshotLocal did not list it", "no test soldier could be created and listed"] call EEM_fnc_atCheck;
    } else {
        diag_log text format ["[EEM] AT234: one B_Soldier_F, script sharing on, %1 attributes read: creator before: create %2 keys + %3 op(s) from genCapture; creator after: create %4 keys + %5 op(s); no genBase (receiver): first pass %6 op(s), second %7", _r234 select 4, (_r234 select 0) select 0, (_r234 select 0) select 1, (_r234 select 1) select 0, (_r234 select 1) select 1, _r234 select 2, _r234 select 3];
        ["AT234.captureBurstPerUnit", (((_r234 select 1) select 1) == 0) && {(_r234 select 2) == 0} && {(_r234 select 3) == 0}, format ["genCapture ops for the unit: creator before %1, creator after %2, receiver first/second pass %3/%4 (%5 attributes read)", (_r234 select 0) select 1, (_r234 select 1) select 1, _r234 select 2, _r234 select 3, _r234 select 4]] call EEM_fnc_atCheck;
    };
    true
