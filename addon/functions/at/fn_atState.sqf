    // The autotest's "fresh start" fingerprint: what Eden and EEM looked like when the autotest
    // began, so the run can put it back and prove it (AT999.cleanState).
    //   ["take"] call EEM_fnc_atState               ->  state (HashMap); also kept in the profile
    //   ["diff", state] call EEM_fnc_atState        ->  ["name: start -> now", ...] ([] = clean)
    //   ["log", state, "after atSync"] call ...     ->  same diff, logged as a leak line (no change)
    //   ["restore", state] call EEM_fnc_atState     ->  number of entities deleted
    // The third 0.6.0 run (2026-12-02 10:28) ended in a fake session (sess_at65, joined), with a
    // live server answering the fake frames and a desync toast: every block put back what it knew
    // it touched, and nothing checked the whole. Covered: the session variables, the dock (side,
    // page, fold, open), the language (preference and the labels on screen), every profile
    // preference an EEM action writes, the open EEM dialogs, and every Eden entity (by id).
    // The profile part is also written to profileNamespace "EEM_atProfileStart" and removed by a
    // clean restore: a run that is killed half-way is repaired by the next "take".
    params [["_mode", "take", [""]], ["_st", createHashMap, [createHashMap]], ["_tag", "", [""]]];
    private _nilTok = "<nil>";
    private _mvars = ["EEM_joined", "EEM_sessionId", "EEM_menuSession", "EEM_detached", "EEM_detachedWorld", "EEM_lastJoin", "EEM_branch", "EEM_sessionTitle", "EEM_lastApplied", "EEM_myOps", "EEM_redoStack", "EEM_missionChanged", "EEM_allowInit", "EEM_dockSide", "EEM_dockCollapsed", "EEM_dockTab", "EEM_dockOpen", "EEM_lang", "EEM_toasts", "EEM_presenceActiveOnly", "EEM_showPeers", "EEM_mapMembers", "EEM_pingSound", "EEM_worldRefusal", "EEM_hostingMode"];
    private _uvars = ["EEM_leftSid", "EEM_dockNoteText"];
    private _pvars = ["EEM_langPref", "EEM_dockSide", "EEM_dockCollapsed", "EEM_dockTab", "EEM_dockOpen", "EEM_dockAdv", "EEM_presenceActiveOnly", "EEM_toasts", "EEM_showPeers", "EEM_mapMembers", "EEM_pingSound", "EEM_autoSaveMin", "EEM_localCopyMin", "EEM_openEdenAtStart", "EEM_mfEnabled", "EEM_displayName", "EEM_myColor", "EEM_serverUrl", "EEM_lastSession", "EEM_hostingMode", "EEM_hostingServerUrl", "EEM_keys"];
    private _dlgs = [313832, 313833, 313834];
    // A dock the user closed stays closed: the mission copy is nil at the start and false after the
    // restore, which is the same state. So the default is what the profile says (AT999, run of 2026-12-16).
    private _dockOpenDefault = ((profileNamespace getVariable ["EEM_dockOpen", true]) isEqualTo true);
    private _defaults = createHashMapFromArray [["EEM_dockOpen", _dockOpenDefault]];
    private _read = {
        params ["_ns", "_k"];
        private _v = _ns getVariable _k;
        // A variable whose absence means its default reads as that default: the dock writes
        // EEM_dockOpen = true when it shows, which is what nil already meant (AT999, run 4).
        if ((isNil "_v") && {(_ns isEqualTo missionNamespace)} && {(_k in _defaults)}) then { _v = _defaults get _k; };
        if (isNil "_v") exitWith { _nilTok };
        if ((_v isEqualType []) || {(_v isEqualType createHashMap)}) then { _v = +_v; };
        _v
    };
    private _write = {
        params ["_ns", "_k", "_v"];
        if (_v isEqualTo _nilTok) then { _ns setVariable [_k, nil]; } else { _ns setVariable [_k, _v]; };
    };
    private _ids = {
        private _out = [];
        private _all = all3DENEntities;
        for "_i" from 0 to 5 do {
            if ((count _all) > _i) then {
                { _out pushBack (get3DENEntityID _x); } forEach (_all select _i);
            };
        };
        // Layers (6) and comments (7) are numbers; an empty scene gives the scalar -999 there.
        private _lc = [];
        {
            _lc = [];
            if ((count _all) > (_x select 0)) then { _lc = _all select (_x select 0); };
            if (!(_lc isEqualType [])) then { _lc = []; };
            private _pf = _x select 1;
            { if ((_x isEqualType 0) && {_x >= 0}) then { _out pushBack (_pf + str _x); }; } forEach _lc;
        } forEach [[6, "L"], [7, "C"]];
        _out
    };
    private _profileOf = {
        private _p = [];
        { _p pushBack [_x, ([profileNamespace, _x] call _read)]; } forEach _pvars;
        _p
    };

    if (_mode == "take") exitWith {
        // A previous run that never reached its restore left its start values here.
        private _left = profileNamespace getVariable ["EEM_atProfileStart", []];
        if ((_left isEqualType []) && {(count _left) > 0}) then {
            { [profileNamespace, (_x select 0), (_x select 1)] call _write; } forEach _left;
            saveProfileNamespace;
            diag_log text format ["[EEM-AT] atState: a previous autotest ended without its restore; %1 profile preferences put back from it", count _left];
        };
        private _s = createHashMap;
        private _m = [];
        { _m pushBack [_x, ([missionNamespace, _x] call _read)]; } forEach _mvars;
        private _u = [];
        { _u pushBack [_x, ([uiNamespace, _x] call _read)]; } forEach _uvars;
        private _p = call _profileOf;
        _s set ["mission", _m];
        _s set ["ui", _u];
        _s set ["profile", _p];
        _s set ["ids", call _ids];
        profileNamespace setVariable ["EEM_atProfileStart", _p];
        saveProfileNamespace;
        diag_log text format ["[EEM-AT] atState: start taken (session='%1' joined=%2 lang=%3 pref=%4 dock side=%5 tab=%6 folded=%7 open=%8, %9 Eden entities)", missionNamespace getVariable ["EEM_sessionId", ""], missionNamespace getVariable ["EEM_joined", false], missionNamespace getVariable ["EEM_lang", "?"], profileNamespace getVariable ["EEM_langPref", "auto"], missionNamespace getVariable ["EEM_dockSide", "?"], missionNamespace getVariable ["EEM_dockTab", "?"], missionNamespace getVariable ["EEM_dockCollapsed", "?"], missionNamespace getVariable ["EEM_dockOpen", "?"], count (_s get "ids")];
        _s
    };

    if ((_mode == "diff") || {(_mode == "log")}) exitWith {
        private _d = [];
        private _now = 0;
        {
            _now = [missionNamespace, (_x select 0)] call _read;
            if (!(_now isEqualTo (_x select 1))) then { _d pushBack format ["mission %1: %2 -> %3", _x select 0, _x select 1, _now]; };
        } forEach (_st getOrDefault ["mission", []]);
        {
            _now = [uiNamespace, (_x select 0)] call _read;
            if (!(_now isEqualTo (_x select 1))) then { _d pushBack format ["ui %1: %2 -> %3", _x select 0, _x select 1, _now]; };
        } forEach (_st getOrDefault ["ui", []]);
        {
            _now = [profileNamespace, (_x select 0)] call _read;
            if (!(_now isEqualTo (_x select 1))) then { _d pushBack format ["profile %1: %2 -> %3", _x select 0, _x select 1, _now]; };
        } forEach (_st getOrDefault ["profile", []]);
        { if (!isNull (findDisplay _x)) then { _d pushBack format ["dialog %1 open", _x]; }; } forEach _dlgs;
        private _i0 = _st getOrDefault ["ids", []];
        private _i1 = call _ids;
        private _extra = _i1 select { !(_x in _i0) };
        private _gone = _i0 select { !(_x in _i1) };
        if ((count _extra) > 0) then { _d pushBack format ["entities left by the tests: %1", _extra]; };
        if ((count _gone) > 0) then { _d pushBack format ["entities of the scene deleted by the tests: %1", _gone]; };
        if ((_mode == "log") && {(count _d) > 0}) then {
            diag_log text format ["[EEM-AT] leak %1: %2", _tag, _d];
        };
        _d
    };

    if (_mode == "restore") exitWith {
        // Dialogs first: an open prompt keeps its own state.
        { if (!isNull (findDisplay _x)) then { (findDisplay _x) closeDisplay 2; }; } forEach _dlgs;
        // Entities the tests made and left (by id; every category but layers and comments).
        private _i0 = _st getOrDefault ["ids", []];
        private _del = [];
        private _all = all3DENEntities;
        for "_i" from 0 to 5 do {
            if ((count _all) > _i) then {
                { if (!((get3DENEntityID _x) in _i0)) then { _del pushBack _x; }; } forEach (_all select _i);
            };
        };
        if ((count _del) > 0) then { isNil { delete3DENEntities _del; }; };
        // The count above is attempts: the run 4 (11:28) logged "1 deleted" and group 75 stayed.
        // Survivors are logged with their type and units, then deleted again by Eden id.
        private _live = call _ids;
        private _left = (_del apply { get3DENEntityID _x }) select { _x in _live };
        if ((count _left) > 0) then {
            private _desc = [];
            {
                private _e = get3DENEntity _x;
                private _nu = -1;
                if (_e isEqualType grpNull) then { _nu = count (units _e); };
                _desc pushBack [_x, typeName _e, _nu];
            } forEach _left;
            diag_log text format ["[EEM-AT] atState: %1 entity(ies) still present after the delete [id, type, units]: %2", count _left, _desc];
            isNil { delete3DENEntities _left; };
        };
        // Layers and comments the tests made (ids "L<n>" / "C<n>" in the fingerprint).
        private _lcDel = 0;
        {
            if ((_x isEqualType "") && {!(_x in _i0)}) then {
                private _n = parseNumber (_x select [1]);
                if ((_x select [0, 1]) == "L") then { remove3DENLayer _n; } else { delete3DENEntities [_n]; };
                _lcDel = _lcDel + 1;
            };
        } forEach (call _ids);
        if (_lcDel > 0) then { diag_log text format ["[EEM-AT] atState: %1 test layer(s) / comment(s) removed", _lcDel]; };
        { [missionNamespace, (_x select 0), (_x select 1)] call _write; } forEach (_st getOrDefault ["mission", []]);
        { [uiNamespace, (_x select 0), (_x select 1)] call _write; } forEach (_st getOrDefault ["ui", []]);
        { [profileNamespace, (_x select 0), (_x select 1)] call _write; } forEach (_st getOrDefault ["profile", []]);
        profileNamespace setVariable ["EEM_atProfileStart", nil];
        saveProfileNamespace;
        // The language: resolved from the restored preference, then every label repainted.
        [] call EEM_fnc_langResolve;
        [] call EEM_fnc_langApply;
        // The dock: side, fold, page and visibility as they were.
        [] call EEM_fnc_dockLayout;
        // From the profile just restored: dockShow writes its argument back there, so reading the
        // mission copy (left open by the tests) would overwrite a dock the user had closed (AT999, run 5).
        [(profileNamespace getVariable ["EEM_dockOpen", true]) isEqualTo true] call EEM_fnc_dockShow;
        // A fresh baseline over what is left, so nothing the tests did is announced later.
        isNil {
            missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
            call EEM_fnc_connRebase;
            ["rebase"] call EEM_fnc_lcCapture;
        };
        diag_log text format ["[EEM-AT] atState: restored (session='%1' joined=%2 lang=%3 pref=%4 dock side=%5 tab=%6 folded=%7 open=%8), %9 test entities deleted", missionNamespace getVariable ["EEM_sessionId", ""], missionNamespace getVariable ["EEM_joined", false], missionNamespace getVariable ["EEM_lang", "?"], profileNamespace getVariable ["EEM_langPref", "auto"], missionNamespace getVariable ["EEM_dockSide", "?"], missionNamespace getVariable ["EEM_dockTab", "?"], missionNamespace getVariable ["EEM_dockCollapsed", "?"], missionNamespace getVariable ["EEM_dockOpen", "?"], count _del];
        count _del
    };
    diag_log text format ["[EEM-AT] atState: unknown mode %1", _mode];
    false
