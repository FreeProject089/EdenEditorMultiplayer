    // Record one change that the other editors do not get, or drop it when the value is back.
    //   [scope, prop, reason, fp, refFp, kind, class, mod] call EEM_fnc_unsyncedNote  ->  "new" | "seen" | "cleared" | ""
    // scope: entity uuid, "mission" or "session". prop: attribute name ("Section.Key" for the
    // mission). fp: fingerprint (hashValue) of the current value; refFp: fingerprint of the value
    // the others hold, used only when the row is created. A row whose fp comes back to its ref is
    // removed (the change was reverted). Values themselves are never stored (AGENTS.md 4.26), so
    // the record can go into a report.
    // Record: uiNamespace "EEM_unsynced" (survives a preview), key "scope|prop", at most
    // EEM_unsyncedCap rows (100), the oldest dropped first. uiNamespace "EEM_unsyncedCount" is the badge.
    if ((count _this) < 4) exitWith { diag_log "[EEM] unsyncedNote: called with fewer than 4 arguments, nothing recorded"; "" };
    private _scope = _this select 0;
    private _prop = _this select 1;
    private _reason = _this select 2;
    private _fp = _this select 3;
    private _ref = _this param [4, ""];
    if (!(_scope isEqualType "") || {!(_prop isEqualType "")} || {!(_reason isEqualType "")}) exitWith { diag_log "[EEM] unsyncedNote: scope, prop or reason is not a string, nothing recorded"; "" };
    if (!(_reason in (call EEM_fnc_unsyncedReasons))) exitWith { diag_log text format ["[EEM] unsyncedNote: unknown reason %1, nothing recorded", _reason]; "" };
    private _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
    uiNamespace setVariable ["EEM_unsynced", _rec];
    private _key = _scope + "|" + _prop;
    private _row = _rec getOrDefault [_key, nil];
    private _now = diag_tickTime;
    private _res = "";
    if (!isNil "_row") then {
        if ((_row get "ref") isEqualTo _fp) then {
            _rec deleteAt _key;
            _res = "cleared";
        } else {
            _row set ["fp", _fp];
            _row set ["reason", _reason];
            _row set ["last", _now];
            _row set ["n", (_row getOrDefault ["n", 1]) + 1];
            _res = "seen";
        };
    };
    if ((_res == "") && {_ref isEqualTo _fp}) then { _res = "same"; };
    if (_res == "") then {
        _row = createHashMapFromArray [
            ["key", _key], ["scope", _scope], ["prop", _prop], ["reason", _reason], ["fp", _fp], ["ref", _ref],
            ["kind", _this param [5, ""]], ["class", _this param [6, ""]], ["mod", _this param [7, ""]],
            ["first", _now], ["last", _now], ["n", 1]
        ];
        _rec set [_key, _row];
        _res = "new";
        uiNamespace setVariable ["EEM_unsyncedNewAt", _now];
        diag_log text format ["[EEM] unsynced: %1 %2 not shared (%3)", _scope, _prop, _reason];
        private _cap = missionNamespace getVariable ["EEM_unsyncedCap", 100];
        if (!(_cap isEqualType 0)) then { _cap = 100; };
        while { (count _rec) > (_cap max 1) } do {
            private _old = "";
            private _oldAt = 1e12;
            { if ((_y get "last") < _oldAt) then { _oldAt = _y get "last"; _old = _x; }; } forEach _rec;
            _rec deleteAt _old;
        };
    };
    if (_res == "same") then { _res = ""; };
    uiNamespace setVariable ["EEM_unsyncedCount", count _rec];
    _res
