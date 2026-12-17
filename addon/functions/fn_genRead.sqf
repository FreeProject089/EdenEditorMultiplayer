    // Read every syncable attribute of one entity: the capture side of generic sync.
    //   [entity, kind, class, detect?] call EEM_fnc_genRead  ->  HashMap  property -> value
    //   detect (default true): also feed the unsynced detector (EEM_genDrops). A caller that
    //   does not read EEM_genDrops passes false and skips the extra reads of code attributes.
    // Only fn_attrSpec properties with plain-data values (fn_genValid); [] means absent
    // and is never sent. Code attributes only while EEM_allowInit is on. "_layer" carries
    // the layer path. Groups also have "x." attributes (fn_extRead); EEM_genGroups = false
    // turns the generic group read off if a mod breaks it.
    params ["_ent", "_kind", ["_class", ""], ["_detect", true]];
    private _out = createHashMap;
    if ((_kind == "Group") && {!(missionNamespace getVariable ["EEM_genGroups", true])}) exitWith { _out };
    if (!([_ent] call EEM_fnc_entAlive)) exitWith { _out };
    private _allow = missionNamespace getVariable ["EEM_allowInit", false];
    // fn_compatRule tests the gate this way; the inline <execute test below must agree with it.
    private _allowT = _allow isEqualTo true;
    // Compatibility sheets (fn_compatRule): neverSend names and shape rules.
    if (isNil {missionNamespace getVariable "EEM_compatRuleMap"}) then { [] call EEM_fnc_compatScan; };
    // The live tables, not a copy: fn_compatScan replaces them and the autotest edits them in place.
    private _ruleMap = missionNamespace getVariable ["EEM_compatRuleMap", createHashMap];
    private _neverMap = missionNamespace getVariable ["EEM_compatNeverMap", createHashMap];
    private _sheetKeys = (count _ruleMap) + (count _neverMap);
    // The sheets' key for each property of this kind ("kind|property", lower case). It depends on
    // the two names only, so it can never go stale; membership is asked of the live tables above.
    private _keyCache = missionNamespace getVariable ["EEM_genSheetKeys", createHashMap];
    missionNamespace setVariable ["EEM_genSheetKeys", _keyCache];
    private _kk = _keyCache getOrDefault [_kind, nil];
    if (isNil "_kk") then {
        _kk = createHashMap;
        _keyCache set [_kind, _kk];
    };
    // Unsynced detector (fn_unsyncedSeen): what this read holds back, and why. Read by fn_genCapture
    // right after the call; other callers ignore it.
    private _udet = (_detect isEqualTo true) && {((missionNamespace getVariable ["EEM_unsyncedOn", true]) isEqualTo true)};
    private _drops = createHashMap;
    // fn_attrOr, fn_getAttr, fn_compatRule and the common cases of fn_genValid are inlined below:
    // at 181 attributes an entity (3den Enhanced loaded) their calls were most of the 3.9 ms a read
    // took (AT269). AT269c compares this loop with the straight calls on every kind of entity.
    {
        private _prop = _x select 0;
        private _isCode = _x select 1;
        private _typed = _x param [2, ""];
        if ((!_isCode) || {_allow}) then {
            // As fn_attrOr: nil reads as [], a one-element array is unwrapped as fn_getAttr does,
            // and [nil] reads as [] (what the RPT's "attrOr: read of ... returned nothing" lines were:
            // no engine error next to any of them in the 12-09 runs). This loop does not log those.
            // unitLoadout is not an Eden attribute and keeps its own read in fn_attrOr.
            private _v = [];
            if (_prop == "unitLoadout") then {
                _v = [_ent, _prop, []] call EEM_fnc_attrOr;
            } else {
                private _raw = _ent get3DENAttribute _prop;
                if (!isNil "_raw") then {
                    _v = _raw;
                    if ((_v isEqualType []) && {(count _v) == 1}) then { _v = _v param [0, []]; };
                };
            };
            // A typed attribute is data, but text in it stays under the code gate (fn_attrSpec).
            if ((_typed != "") && {_v isEqualType ""} && {!_allow}) then { if (_udet) then { _drops set [_prop, [_v, "code_off", ""]]; }; _v = []; };
            // A diary <execute> link is code (fn_compatRule, fn_attrAllowed).
            if ((!_allow) && {_v isEqualType ""} && {((toLower _v) find "<execute") >= 0}) then { if (_udet) then { _drops set [_prop, [_v, "code_off", ""]]; }; _v = []; };
            if ((_sheetKeys > 0) && {!(_v isEqualTo [])}) then {
                private _ck = _kk getOrDefault [_prop, ""];
                if (_ck == "") then {
                    _ck = toLower (format ["%1|%2", _kind, _prop]);
                    _kk set [_prop, _ck];
                };
                // fn_compatRule answers "" unless a sheet names this key, or (gate off) the value is
                // an array holding an <execute> link; a string holding one was dropped just above.
                private _ask = (_ck in _ruleMap) || {_ck in _neverMap} || {(!_allowT) && {_v isEqualType []} && {((toLower (str _v)) find "<execute") >= 0}};
                if (_ask) then {
                    private _why = [_kind, _prop, _v] call EEM_fnc_compatRule;
                    if (_why != "") then { if (_udet) then { _drops set [_prop, [_v, "sheet", _why]]; }; _v = []; };
                };
            };
            if (!(_v isEqualTo [])) then {
                // What genValid accepts for a scalar or a string; anything else (an array) is walked there.
                private _gv = (_v isEqualType true) || {(_v isEqualType 0) && {(finite _v)} && {((abs _v) < 1000000000000)}} || {(_v isEqualType "") && {(count _v) <= 20000}};
                if (!_gv) then { _gv = [_v] call EEM_fnc_genValid; };
                if (_gv) then { _out set [_prop, _v]; } else { if (_udet) then { _drops set [_prop, [_v, "too_large", ""]]; }; };
            };
        } else {
            // A code attribute is not read for sending while the gate is off; read for the detector only.
            if (_udet) then {
                private _cv = [];
                private _rawc = _ent get3DENAttribute _prop;
                if (!isNil "_rawc") then {
                    _cv = _rawc;
                    if ((_cv isEqualType []) && {(count _cv) == 1}) then { _cv = _cv param [0, []]; };
                };
                if (!(_cv isEqualTo [])) then { _drops set [_prop, [_cv, "code_off", ""]]; };
            };
        };
    } forEach ([_kind, _class] call EEM_fnc_attrSpec);
    missionNamespace setVariable ["EEM_genDrops", _drops];
    if (_kind != "Group") then {
        private _lp = [_ent] call EEM_fnc_layerPath;
        if (_lp != "") then { _out set ["_layer", _lp]; };
    };
    _out
