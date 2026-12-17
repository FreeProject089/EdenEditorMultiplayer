    // Sender side of the unsynced detector: compare what one read held back with what it held
    // back last time, and record or clear rows (fn_unsyncedNote).
    //   [scope, kind, class, drops, sent, prev, isMission, entity] call EEM_fnc_unsyncedSeen  ->  rows touched
    // Called right after a read that already happens: fn_genCapture after fn_genRead (one entity),
    // fn_captureMission after fn_missionAttrSnap (scope "mission"). No extra walk of the mission.
    //   drops: HashMap prop -> [value, code, why] the read did not send (code: "code_off",
    //          "sheet" with fn_compatRule's text in why, "too_large", "not_allowed").
    //   sent:  HashMap prop -> value the read does send (a row for it is cleared: it travels now).
    //   prev:  what was last sent (EEM_genBase entry / EEM_missionBaseline), nil on the first read.
    // Shadow: missionNamespace "EEM_unsyncedShadow" scope -> HashMap prop -> fingerprint of the value
    // the others hold, "_t" -> time of the last read. The first read adopts silently: joining a
    // mission full of held-back values records nothing.
    // Attributes past the per-class cap of fn_attrSpec (EEM_attrSpecDropped) are read here, only
    // for classes that have some (none in the vanilla game: the cap is 300).
    // A value that changes with no user history event since the previous read of the entity, or
    // more than EEM_unsyncedChurnMax (6) times a minute, "changes by itself" (an engine-normalised
    // value, a cache): it is demoted for the session (EEM_unsyncedSelf kind|prop), never recorded.
    // The first unstamped change of a property is held, not demoted (a user edit can miss its stamp).
    if ((count _this) < 6) exitWith { diag_log "[EEM] unsyncedSeen: called with fewer than 6 arguments"; 0 };
    if (!((missionNamespace getVariable ["EEM_unsyncedOn", true]) isEqualTo true)) exitWith { 0 };
    private _t0 = diag_tickTime;
    private _scope = _this select 0;
    private _kind = _this select 1;
    private _class = _this select 2;
    private _drops = _this select 3;
    private _sent = _this select 4;
    private _prev = _this param [5, nil];
    private _isMis = (_this param [6, false]) isEqualTo true;
    private _ent = _this param [7, objNull];
    if (!(_drops isEqualType createHashMap)) then { _drops = createHashMap; };
    if (!(_sent isEqualType createHashMap)) then { _sent = createHashMap; };
    if (!_isMis) then {
        private _capped = (missionNamespace getVariable ["EEM_attrSpecDropped", createHashMap]) getOrDefault [(_kind + "|" + _class), []];
        {
            private _cv = [_ent, _x, []] call EEM_fnc_attrOr;
            if (!(_cv isEqualTo [])) then { _drops set [_x, [_cv, "spec_cap", ""]]; };
        } forEach _capped;
    };
    private _all = missionNamespace getVariable ["EEM_unsyncedShadow", createHashMap];
    missionNamespace setVariable ["EEM_unsyncedShadow", _all];
    private _sh = _all getOrDefault [_scope, nil];
    private _now = diag_tickTime;
    private _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
    if ((isNil "_sh") || {isNil "_prev"}) exitWith {
        // A row that is still open (the shadow was lost: preview, rebaseline) keeps its reference,
        // so re-adopting does not count the held-back value as synced.
        _sh = createHashMap;
        {
            private _open = _rec getOrDefault [(_scope + "|" + _x), nil];
            if (isNil "_open") then { _sh set [_x, [(_y select 0)] call EEM_fnc_unsyncedFp]; } else { _sh set [_x, _open get "ref"]; };
        } forEach _drops;
        _sh set ["_t", _now];
        _all set [_scope, _sh];
        0
    };
    private _self = missionNamespace getVariable ["EEM_unsyncedSelf", createHashMap];
    missionNamespace setVariable ["EEM_unsyncedSelf", _self];
    private _churn = missionNamespace getVariable ["EEM_unsyncedChurn", createHashMap];
    missionNamespace setVariable ["EEM_unsyncedChurn", _churn];
    private _churnMax = missionNamespace getVariable ["EEM_unsyncedChurnMax", 6];
    // The mission has no reliable history event (fn_missionPoll), so only the churn rule applies there.
    private _user = _isMis || {((uiNamespace getVariable ["EEM_userEditAt", -1]) >= (_sh getOrDefault ["_t", 0]))};
    private _touched = 0;
    {
        private _p = _x;
        private _raw = _y select 0;
        private _code = _y select 1;
        private _why = _y param [2, ""];
        private _fp = [_raw] call EEM_fnc_unsyncedFp;
        private _ref = _sh getOrDefault [_p, nil];
        if (isNil "_ref") then {
            // Held back now but sent before (code sync switched off): the others hold the sent value.
            _ref = "";
            private _pv = _prev getOrDefault [_p, nil];
            if (!isNil "_pv") then {
                if (_isMis && {_pv isEqualType []} && {(count _pv) == 3}) then { _pv = _pv select 2; };
                _ref = [_pv] call EEM_fnc_unsyncedFp;
            };
            _sh set [_p, _ref];
        };
        private _sk = _kind + "|" + _p;
        if (!(_fp isEqualTo _ref)) then {
            if (_sk in _self) then {
                _sh set [_p, _fp];
            } else {
                private _cw = _churn getOrDefault [_sk, [_now, 0, 0]];
                if ((_now - (_cw select 0)) > 60) then { _cw = [_now, 0, (_cw param [2, 0])]; };
                _cw set [1, (_cw select 1) + 1];
                if (!_user) then { _cw set [2, (_cw param [2, 0]) + 1]; };
                _churn set [_sk, _cw];
                // A user edit can miss its stamp (made in the suspend window after a remote apply):
                // the first unstamped change is only held (shadow kept, so the next stamped read
                // still sees it); a second one, or a burst, demotes the property.
                if ((!_user) && {(_cw select 2) < 2} && {(_cw select 1) <= _churnMax}) then {
                    diag_log text format ["[EEM] unsynced: %1 %2 changed with no user edit since the last read, held once", _kind, _p];
                } else {
                if ((!_user) || {(_cw select 1) > _churnMax}) then {
                    _self set [_sk, true];
                    _sh set [_p, _fp];
                    [_scope, _p] call EEM_fnc_unsyncedClear;
                    diag_log text format ["[EEM] unsynced: %1 %2 changes by itself (user edit=%3, changes this minute=%4), never reported this session", _kind, _p, _user, _cw select 1];
                } else {
                    private _rid = _code;
                    private _mod = "";
                    if (_code == "sheet") then {
                        _rid = "rule";
                        if ((_why find "never sent") == 0) then { _rid = "never_send"; };
                        if (((_why find "allow init") >= 0) || {(_why find "<execute") >= 0}) then { _rid = "code_off"; };
                        private _at = _why find "sheet of ";
                        if (_at >= 0) then {
                            private _tail = _why select [_at + 9];
                            _mod = (_tail splitString ")") param [0, ""];
                        };
                    };
                    [_scope, _p, _rid, _fp, _ref, _kind, _class, _mod] call EEM_fnc_unsyncedNote;
                    _touched = _touched + 1;
                };
                };
            };
        } else {
            if ((_scope + "|" + _p) in _rec) then { [_scope, _p] call EEM_fnc_unsyncedClear; _touched = _touched + 1; };
        };
    } forEach _drops;
    // Sent now (code sync switched on, value back within bounds): the row is answered.
    if ((count _rec) > 0) then {
        {
            // not_allowed is decided after this read (fn_captureMission, fn_attrAllowed): kept.
            private _sr = _rec getOrDefault [(_scope + "|" + _x), nil];
            if ((!isNil "_sr") && {(_sr get "reason") != "not_allowed"}) then { [_scope, _x] call EEM_fnc_unsyncedClear; _touched = _touched + 1; };
        } forEach _sent;
    };
    // Held back before, absent now: forget the shadow entry, and a row for it.
    {
        if ((_x != "_t") && {!(_x in _drops)}) then {
            _sh deleteAt _x;
            if ((_scope + "|" + _x) in _rec) then { [_scope, _x] call EEM_fnc_unsyncedClear; };
        };
    } forEach (keys _sh);
    _sh set ["_t", _now];
    private _cost = missionNamespace getVariable ["EEM_unsyncedCost", [0, 0, 0]];
    private _dt = diag_tickTime - _t0;
    missionNamespace setVariable ["EEM_unsyncedCost", [(_cost select 0) + _dt, (_cost select 1) + 1, (_cost select 2) max _dt]];
    _touched
