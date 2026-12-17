    // Read the synced mission attributes: "section.key" -> [section, key, value].
    //   call EEM_fnc_missionAttrSnap  ->  HashMap
    // Plain data only (fn_genValid): strings, numbers, booleans and arrays of those (the date
    // and time are arrays). nil and anything else are skipped.
    // Most of the few hundred candidate names are undefined, so only the names that answered are
    // read every time. The rest is probed once in full at the start, then one fifth at a time
    // every 6 s (the whole list still every 30 s): the full probe of 198 names cost 16-21 ms in
    // one frame once a minute on 2026-12-14, a fifth of it is spread out.
    private _res = createHashMap;
    if (!is3DEN) exitWith { _res };
    private _list = call EEM_fnc_missionAttrList;
    private _live = missionNamespace getVariable ["EEM_missionAttrLive", []];
    private _probeAt = missionNamespace getVariable ["EEM_missionAttrProbeAt", -100];
    private _full = ((count _live) == 0) && {_probeAt < 0};
    private _src = _list;
    private _slice = [];
    private _sliceOn = false;
    if (!_full) then {
        _src = +_live;
        if ((diag_tickTime - _probeAt) > 6) then {
            _sliceOn = true;
            private _n = count _list;
            private _cur = missionNamespace getVariable ["EEM_missionAttrCursor", 0];
            private _sz = ceil (_n / 5);
            for "_i" from 0 to ((_sz min _n) - 1) do { _slice pushBack (_list select ((_cur + _i) mod (_n max 1))); };
            missionNamespace setVariable ["EEM_missionAttrCursor", (_cur + _sz) mod (_n max 1)];
            { _src pushBackUnique _x; } forEach _slice;
        };
    };
    private _answered = [];
    private _allowCode = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    private _codeAttrs = missionNamespace getVariable ["EEM_missionCodeAttrs", createHashMap];
    private _udet = (missionNamespace getVariable ["EEM_unsyncedOn", true]) isEqualTo true;
    private _drops = createHashMap;
    {
        private _sec = _x select 0;
        private _key = _x select 1;
        private _v = _sec get3DENMissionAttribute _key;
        if (!isNil "_v") then { _answered pushBack _x; };
        // Mission code is read only while code sync is on, so turning it on later makes it
        // look new and it gets sent.
        // Unsynced detector (fn_unsyncedSeen, called by fn_captureMission): what is held back, and why.
        if (!isNil "_v") then { if ([_key, _sec] call EEM_fnc_isCodeKey) then { if (!_allowCode) then { if (_udet) then { _drops set [(_sec + "." + _key), [_v, "code_off", ""]]; }; _v = nil; }; }; };
        if (!isNil "_v") then { if (!_allowCode && {(_sec + "." + (toLower _key)) in _codeAttrs} && {_v isEqualType ""}) then { if (_udet) then { _drops set [(_sec + "." + _key), [_v, "code_off", ""]]; }; _v = nil; }; };
        if (!isNil "_v") then {
            private _why = ["Mission", (_sec + "." + _key), _v] call EEM_fnc_compatRule;
            if (_why != "") then { if (_udet) then { _drops set [(_sec + "." + _key), [_v, "sheet", _why]]; }; _v = nil; };
        };
        if (!isNil "_v") then {
            if ([_v] call EEM_fnc_genValid) then {
                private _ik = _sec + "." + _key;
                _res set [_ik, [_sec, _key, _v]];
            } else {
                if (_udet) then { _drops set [(_sec + "." + _key), [_v, "too_large", ""]]; };
            };
        };
    } forEach _src;
    missionNamespace setVariable ["EEM_missionDrops", _drops];
    if (_full) then {
        missionNamespace setVariable ["EEM_missionAttrLive", _answered];
        missionNamespace setVariable ["EEM_missionAttrProbeAt", diag_tickTime];
        diag_log text format ["[EEM] missionAttrSnap: probed %1 candidates, %2 answered", count _list, count _answered];
    };
    // A slice pass: the live list becomes what answered (live names that went nil drop out, slice
    // names that answer join).
    if (_sliceOn) then {
        missionNamespace setVariable ["EEM_missionAttrLive", _answered];
        missionNamespace setVariable ["EEM_missionAttrProbeAt", diag_tickTime];
    };
    _res
