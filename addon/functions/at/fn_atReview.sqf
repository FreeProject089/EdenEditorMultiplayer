    // Autotest cases AT117-AT122: fixes from the addon review (digest hash, restore order,
    // parked type changes, prefs answer, terrain refusal record, merge without a pending one).
    // A separate function with locals declared up front, so a refused form only loses these
    // cases (§4.15). Every variable a case touches is saved and put back, inside isNil so the
    // pump cannot run in between; nothing is sent to the server.
    private _long = "ent_0123456789abcdef|Object|B_Soldier_F|1500,2500,0|0,0,90|name=Alpha;";
    private _h = [];
    private _ok = false;
    private _mis = createHashMap;
    private _dirty = false;
    private _r1 = false;
    private _r2 = false;
    private _c1 = "";
    private _c2 = "";
    private _a = createHashMap;
    private _d = createHashMap;
    private _sv = [];
    private _wr = createHashMap;
    private _pend = [];

    // AT117 - djb2hex matches the server's djb2 (reference values from server-rs/src/snapshots.rs). The old
    // float version drifted from the fourth character on.
    _h pushBack ([""] call EEM_fnc_djb2hex);
    _h pushBack (["#"] call EEM_fnc_djb2hex);
    _h pushBack (["hello world"] call EEM_fnc_djb2hex);
    _h pushBack ([(_long + _long + _long)] call EEM_fnc_djb2hex);
    _ok = _h isEqualTo ["00001505", "0002b5c8", "3551c8c1", "dfc31e4d"];
    ["AT117.djb2MatchesServer", _ok, format ["got=%1 want=[00001505,0002b5c8,3551c8c1,dfc31e4d]", _h]] call EEM_fnc_atCheck;

    // AT118 - restoreSnapshot deletes groups last: the group category is index 1, objects 0 (§4.20).
    _c1 = [0] call EEM_fnc_kindAt;
    _c2 = [1] call EEM_fnc_kindAt;
    ["AT118.kindIndexGroups", (_c1 == "Object") && {_c2 == "Group"}, format ["index0=%1 index1=%2", _c1, _c2]] call EEM_fnc_atCheck;

    // AT119 - a parked waypoint follows a waypointType change; a logicType on a waypoint is ignored.
    isNil {
        _mis = missionNamespace getVariable ["EEM_missing", createHashMap];
        _dirty = missionNamespace getVariable ["EEM_missingDirty", false];
        _mis set ["at119_wp", createHashMapFromArray [["kind", "Waypoint"], ["class", "Move"], ["position", [0, 0, 0]], ["rotation", [0, 0, 0]], ["attrs", createHashMap]]];
        missionNamespace setVariable ["EEM_missing", _mis];
        _r1 = ["entity.type", "at119_wp", createHashMapFromArray [["waypointType", "SAD"]]] call EEM_fnc_missingApply;
        _r2 = ["entity.type", "at119_wp", createHashMapFromArray [["logicType", "Logic"]]] call EEM_fnc_missingApply;
        _c1 = (_mis getOrDefault ["at119_wp", createHashMap]) getOrDefault ["class", ""];
        _mis deleteAt "at119_wp";
        missionNamespace setVariable ["EEM_missingDirty", _dirty];
    };
    ["AT119.missingWaypointType", (_r1 isEqualTo true) && {(_r2 isEqualTo false)} && {_c1 == "SAD"}, format ["wpType=%1 logicOnWp=%2 class=%3", _r1, _r2, _c1]] call EEM_fnc_atCheck;

    // AT120 - prefs.set answers every preference it can set (the value written is the current one).
    _a = [createHashMapFromArray [["mapMembers", (missionNamespace getVariable ["EEM_mapMembers", true])]]] call EEM_fnc_actPrefsSet;
    _d = _a getOrDefault ["data", createHashMap];
    _ok = (_a getOrDefault ["ok", false]) isEqualTo true;
    ["AT120.prefsAnswerComplete", _ok && {("mapMembers" in _d)} && {("pingSound" in _d)} && {("activeOnly" in _d)}, format ["answer=%1", _a]] call EEM_fnc_atCheck;

    // AT121 - a refusal decided here keeps what "Stay here" needs, and worldStay refuses a record
    // without a session id. No session id in the frame, so worldRefuse sends no leave.
    isNil {
        _sv = [
            missionNamespace getVariable ["EEM_lastJoin", createHashMap],
            missionNamespace getVariable ["EEM_refusedSid", ""],
            missionNamespace getVariable ["EEM_worldRefusal", createHashMap],
            missionNamespace getVariable ["EEM_joined", false],
            missionNamespace getVariable ["EEM_sessionId", ""],
            missionNamespace getVariable ["EEM_menuSession", ""],
            missionNamespace getVariable ["EEM_listening", false]
        ];
        missionNamespace setVariable ["EEM_lastJoin", createHashMapFromArray [["sid", "sess_at121"], ["code", "AT121C"], ["password", "at121"]]];
        [createHashMapFromArray [["kind", "session.state"]], createHashMapFromArray [["ok", false], ["message", "AT121 terrain check (test)"], ["world", "AT121World"], ["have", worldName]]] call EEM_fnc_worldRefuse;
        _wr = missionNamespace getVariable ["EEM_worldRefusal", createHashMap];
        missionNamespace setVariable ["EEM_worldRefusal", createHashMapFromArray [["world", "AT121World"]]];
        _r1 = call EEM_fnc_worldStay;
        missionNamespace setVariable ["EEM_lastJoin", _sv select 0];
        missionNamespace setVariable ["EEM_refusedSid", _sv select 1];
        missionNamespace setVariable ["EEM_worldRefusal", _sv select 2];
        missionNamespace setVariable ["EEM_joined", _sv select 3];
        missionNamespace setVariable ["EEM_sessionId", _sv select 4];
        missionNamespace setVariable ["EEM_menuSession", _sv select 5];
        missionNamespace setVariable ["EEM_listening", _sv select 6];
    };
    _ok = ((_wr getOrDefault ["sid", ""]) == "sess_at121") && {((_wr getOrDefault ["code", ""]) == "AT121C")} && {((_wr getOrDefault ["password", ""]) == "at121")} && {((_wr getOrDefault ["world", ""]) == "AT121World")};
    ["AT121.worldRefusalRecord", _ok && {(_r1 isEqualTo false)}, format ["sid=%1 code=%2 world=%3 stayWithoutSid=%4", _wr getOrDefault ["sid", ""], _wr getOrDefault ["code", ""], _wr getOrDefault ["world", ""], _r1]] call EEM_fnc_atCheck;

    // AT122 - "keep mine / keep theirs" with no refused merge pending stops before sending.
    isNil {
        _pend = missionNamespace getVariable ["EEM_dockPending", []];
        missionNamespace setVariable ["EEM_dockPending", []];
        _r1 = ["ours"] call EEM_fnc_dockMerge;
        missionNamespace setVariable ["EEM_dockPending", _pend];
    };
    ["AT122.mergeNoPending", (_r1 isEqualTo false), format ["returned=%1", _r1]] call EEM_fnc_atCheck;
    true
