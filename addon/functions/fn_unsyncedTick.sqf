    // Frame pump step of the unsynced detector, paced to twice a second. No scan of the mission:
    // detection rides on reads that already happen (fn_genCapture, fn_captureMission, fn_makeUpdateOps,
    // fn_genWrite, fn_applyMissionAttr, fn_dispatchMsg). This step only keeps the record tidy:
    //   - a new session or another mission empties it;
    //   - an edit made while detached (other terrain) is one row;
    //   - every 5 s, rows of entities that no longer exist go, and server refusals of an edit that
    //     the heal already undid (locked, viewer) go after 5 minutes;
    //   - one chat line per burst of new rows: 2 s after the last one, at most every 2 minutes,
    //     never when the player turned it off (profileNamespace "EEM_unsyncedNotify", fn_actPrefsSet).
    //   call EEM_fnc_unsyncedTick  ->  nothing
    private _now = diag_tickTime;
    if ((_now - (missionNamespace getVariable ["EEM_unsyncedTickAt", -10])) < 0.5) exitWith {};
    missionNamespace setVariable ["EEM_unsyncedTickAt", _now];
    private _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
    // Owner of the record: [session, mission load]. EEM_loadAt is stamped by init3DEN's
    // OnMissionNew / OnMissionLoad only for a real new or loaded mission: not for a preview round
    // trip, nor for the local-copy Save As (which renames the mission, so missionName is not used).
    // An empty session id (between a preview and the resume, or after leaving) keeps the record.
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    private _load = uiNamespace getVariable ["EEM_loadAt", -1];
    private _owner = [_sid, _load];
    private _was = uiNamespace getVariable ["EEM_unsyncedFor", ["", -1]];
    private _changed = (!(_load isEqualTo (_was param [1, -1]))) || {(_sid != "") && {(_was param [0, ""]) != ""} && {_sid != (_was param [0, ""])}};
    if ((_sid != "") && {(_was param [0, ""]) == ""}) then { uiNamespace setVariable ["EEM_unsyncedFor", _owner]; };
    if (_changed) then {
        uiNamespace setVariable ["EEM_unsyncedFor", _owner];
        if ((count _rec) > 0) then {
            diag_log text format ["[EEM] unsyncedTick: session or mission changed (%1), %2 row(s) dropped", _owner, count _rec];
            _rec = createHashMap;
            uiNamespace setVariable ["EEM_unsynced", _rec];
        };
        missionNamespace setVariable ["EEM_unsyncedShadow", createHashMap];
        missionNamespace setVariable ["EEM_unsyncedSelf", createHashMap];
        missionNamespace setVariable ["EEM_unsyncedChurn", createHashMap];
    };
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) then {
        private _ue = uiNamespace getVariable ["EEM_userEditAt", -1];
        if (_ue > (missionNamespace getVariable ["EEM_unsyncedDetachedAt", -1])) then {
            missionNamespace setVariable ["EEM_unsyncedDetachedAt", _ue];
            if (_ue > 0) then { ["session", "terrain", "detached", hashValue _ue, "", "", worldName, ""] call EEM_fnc_unsyncedNote; };
        };
    };
    // Entity rows are pruned only while the identity map is settled: during a rebaseline or the
    // resume after a preview, edenAny fails for live entities too.
    private _settled = ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) && {!((missionNamespace getVariable ["EEM_rebaselinePending", false]) isEqualTo true)} && {isNil {missionNamespace getVariable "EEM_restorePending"}};
    if (_settled && {(_now - (missionNamespace getVariable ["EEM_unsyncedPruneAt", -10])) > 5}) then {
        missionNamespace setVariable ["EEM_unsyncedPruneAt", _now];
        private _gone = [];
        {
            private _sc = _y get "scope";
            private _rs = _y get "reason";
            if (!(_sc in ["mission", "session"]) && {(_sc find "session:") != 0}) then {
                if (!([([_sc] call EEM_fnc_edenAny)] call EEM_fnc_entAlive)) then { _gone pushBack _x; };
            };
            if ((_rs in ["locked", "viewer"]) && {(_now - (_y get "last")) > 300}) then { _gone pushBack _x; };
        } forEach _rec;
        { _rec deleteAt _x; } forEach _gone;
    };
    uiNamespace setVariable ["EEM_unsyncedCount", count _rec];
    private _newAt = uiNamespace getVariable ["EEM_unsyncedNewAt", -1];
    private _said = uiNamespace getVariable ["EEM_unsyncedSaidAt", -1000];
    if ((_newAt > _said) && {(_now - _newAt) > 2} && {(count _rec) > 0}) then {
        if ((_now - _said) > 120) then {
            uiNamespace setVariable ["EEM_unsyncedSaidAt", _now];
            if ((profileNamespace getVariable ["EEM_unsyncedNotify", true]) isEqualTo true) then {
                [(["unsynced.note", count _rec] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
            } else {
                diag_log text format ["[EEM] unsyncedTick: %1 change(s) not shared (notice turned off)", count _rec];
            };
        };
    };
