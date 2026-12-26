    // Unsynced rows that come from the server or from a remote op this PC did not write.
    //   ["rejected", msg] call EEM_fnc_unsyncedRemote   op.rejected for an own op (fn_dispatchMsg)
    //   ["denied", msg] call ...                        error op-denied, counted only when it refused an
    //                                                   edit: a refused restore or save is no unshared edit
    //   ["refused", uuid, kind, class, prop, reason, mod] call ...   a remote value not written here
    //     remote_mod_missing is one row per kind + property (scope "session:<kind>"), not per entity:
    //     a join with one mod missing would otherwise fill the record with one row per object.
    //   ["applied", uuid, prop] call ...                a remote value written: its row is answered
    // -> true when a row was recorded or cleared.
    // The own op is found by operationId in EEM_myOps (fn_sendOp) to name the attribute.
    if ((count _this) < 2) exitWith { diag_log "[EEM] unsyncedRemote: called with fewer than 2 arguments"; false };
    private _mode = _this select 0;
    if (!((missionNamespace getVariable ["EEM_unsyncedOn", true]) isEqualTo true)) exitWith { false };
    if (_mode == "applied") exitWith {
        private _ak = (_this select 1) + "|" + (_this param [2, ""]);
        if (!(_ak in (uiNamespace getVariable ["EEM_unsynced", createHashMap]))) exitWith { false };
        ([(_this select 1), (_this param [2, ""])] call EEM_fnc_unsyncedClear) > 0
    };
    if (_mode == "refused") exitWith {
        if ((count _this) < 6) exitWith { diag_log "[EEM] unsyncedRemote: refused needs uuid, kind, class, prop and reason"; false };
        private _rsc = _this select 1;
        if ((_this select 5) isEqualTo "remote_mod_missing") then { _rsc = "session:" + (_this select 2); };
        private _r = [_rsc, (_this select 4), (_this select 5), hashValue (diag_tickTime), "", (_this select 2), (_this select 3), (_this param [6, ""])] call EEM_fnc_unsyncedNote;
        _r != ""
    };
    private _m = _this select 1;
    if (!(_m isEqualType createHashMap)) exitWith { diag_log "[EEM] unsyncedRemote: message is not a HashMap"; false };
    if (_mode == "denied") exitWith {
        if (!((_m getOrDefault ["code", ""]) isEqualTo "op-denied")) exitWith { false };
        // A refused op names it (0.7.1); older servers say "role <role> lacks <right>" for an op only.
        private _dd = _m getOrDefault ["detail", ""];
        private _isOp = ("operationId" in _m) || {(_dd isEqualType "") && {((_dd find "role ") == 0) && {(_dd find " lacks ") > 0}}};
        if (!_isOp) exitWith { ["info", "unsynced", "refusal not counted", ["detail", _dd, "why", "not an edit"]] call EEM_fnc_log; false };
        private _dw = ["edits_off", "viewer"] select ((missionNamespace getVariable ["EEM_myRole", ""]) isEqualTo "viewer");
        private _rd = ["session", "edit", _dw, hashValue (diag_tickTime), "", "", "", ""] call EEM_fnc_unsyncedNote;
        _rd != ""
    };
    if (_mode != "rejected") exitWith { diag_log text format ["[EEM] unsyncedRemote: unknown mode %1", _mode]; false };
    private _code = _m getOrDefault ["code", ""];
    private _why = "";
    if (_code isEqualTo "entity-locked") then { _why = "locked"; };
    if (_code isEqualTo "code-disabled") then { _why = "code_rejected"; };
    if (_code isEqualTo "detached") then { _why = "detached"; };
    if (_why == "") exitWith { diag_log text format ["[EEM] unsyncedRemote: op.rejected code %1 has no unsynced reason", _code]; false };
    private _oid = _m getOrDefault ["operationId", ""];
    private _scope = _m getOrDefault ["entityId", ""];
    if (!(_scope isEqualType "")) then { _scope = ""; };
    private _prop = "edit";
    {
        if ((_x getOrDefault ["operationId", ""]) isEqualTo _oid) then {
            private _ty = _x getOrDefault ["type", ""];
            private _pl = _x getOrDefault ["payload", createHashMap];
            if (!(_pl isEqualType createHashMap)) then { _pl = createHashMap; };
            _prop = _ty;
            if (_ty == "entity.attribute") then { _prop = _pl getOrDefault ["key", "edit"]; };
            if (_ty == "entity.transform") then { _prop = "position"; };
            if (_ty == "mission.attribute") then { _scope = "mission"; _prop = format ["%1.%2", _pl getOrDefault ["section", ""], _pl getOrDefault ["key", ""]]; };
        };
    } forEach (missionNamespace getVariable ["EEM_myOps", []]);
    if (_scope == "") then { _scope = "session"; };
    if (!(_prop isEqualType "")) then { _prop = "edit"; };
    private _rr = [_scope, _prop, _why, hashValue _oid, "", "", "", ""] call EEM_fnc_unsyncedNote;
    _rr != ""
