    // Autotest cases AT430-AT438 (0.7.1): one server address for the whole panel, Eden reopened by
    // EEM on another session, a session file that moves everyone's terrain, and what an import says.
    // Called scheduled from fn_atCoverage (AT433 waits for a socket). Fixtures only, except
    // AT433, which really dials a dead port of this PC; no session frame leaves the game and every
    // variable touched is put back.
    private _ok = false;
    private _r = [];
    private _bad = [];

    // AT430 - whatever was picked, one address: a server elsewhere is also the hosting mode
    // "Another server", this PC's is not, and nonsense changes nothing.
    _r = [
        ["plan", " https://eem.example.org/v1/health ", "lan"] call EEM_fnc_srvPick,
        ["plan", "wss://eem.example.org", "tunnel"] call EEM_fnc_srvPick,
        ["plan", "ws://127.0.0.1:8091/v1/health", "shared"] call EEM_fnc_srvPick,
        ["plan", "", "shared"] call EEM_fnc_srvPick,
        ["plan", "ws://127.0.0.1:8091", "tunnel"] call EEM_fnc_srvPick,
        (["plan", "not an address", "lan"] call EEM_fnc_srvPick) select 0
    ];
    _ok = _r isEqualTo [[true, "wss://eem.example.org", "shared"], [true, "wss://eem.example.org", "shared"], [true, "ws://127.0.0.1:8091", "lan"], [true, "", "lan"], [true, "ws://127.0.0.1:8091", "tunnel"], false];
    ["AT430.oneServerPlan", _ok, format ["%1", _r]] call EEM_fnc_atCheck;

    // AT431 - a server running on this PC is tried on its own port before the plain defaults, after
    // a port someone chose, and never in place of a server elsewhere.
    _r = [
        ["ws://127.0.0.1:8090", "", "ws://127.0.0.1:8093"] call EEM_fnc_dockUrlCandidates,
        ["ws://127.0.0.1:9100", "", "ws://127.0.0.1:8093"] call EEM_fnc_dockUrlCandidates,
        ["wss://eem.example.org", "", "ws://127.0.0.1:8093"] call EEM_fnc_dockUrlCandidates
    ];
    _ok = _r isEqualTo [["ws://127.0.0.1:8093", "ws://127.0.0.1:8090", "ws://127.0.0.1:8091"], ["ws://127.0.0.1:9100", "ws://127.0.0.1:8093", "ws://127.0.0.1:8090", "ws://127.0.0.1:8091"], ["wss://eem.example.org"]];
    ["AT431.runningServerFirst", _ok, format ["%1", _r]] call EEM_fnc_atCheck;

    // AT432 - an invite keeps its code whatever the address drags along, and a server elsewhere is
    // never announced with this PC's tunnel (nor the other way round).
    private _p1 = ["parse", "wss://eem.example.org/v1/health code AT432C"] call EEM_fnc_dockInvite;
    private _p2 = ["parse", "https://eem.example.org/ code AT432C"] call EEM_fnc_dockInvite;
    private _sv432 = [missionNamespace getVariable ["EEM_shareUrl", ""], missionNamespace getVariable ["EEM_menuUrl", ""], uiNamespace getVariable ["EEM_hosting", createHashMap]];
    isNil {
        uiNamespace setVariable ["EEM_hosting", createHashMapFromArray [["lan", ["192.0.2.4"]], ["turl", "wss://at432.trycloudflare.com"], ["shared", "wss://eem.example.org"]]];
        missionNamespace setVariable ["EEM_shareUrl", "wss://at432.trycloudflare.com"];
        _r = [];
        { missionNamespace setVariable ["EEM_menuUrl", _x]; _r pushBack (["share"] call EEM_fnc_dockInvite); } forEach ["ws://127.0.0.1:8090", "ws://192.0.2.4:8090", "ws://198.51.100.9:8090"];
        missionNamespace setVariable ["EEM_shareUrl", "wss://eem.example.org"];
        { missionNamespace setVariable ["EEM_menuUrl", _x]; _r pushBack (["share"] call EEM_fnc_dockInvite); } forEach ["ws://127.0.0.1:8090", "wss://eem.example.org"];
        missionNamespace setVariable ["EEM_shareUrl", _sv432 select 0];
        missionNamespace setVariable ["EEM_menuUrl", _sv432 select 1];
        uiNamespace setVariable ["EEM_hosting", _sv432 select 2];
    };
    _ok = ((_p1 get "urls") isEqualTo ["wss://eem.example.org"]) && {(_p1 get "code") isEqualTo "AT432C"} && {(_p2 get "urls") isEqualTo ["wss://eem.example.org"]} && {_r isEqualTo ["wss://at432.trycloudflare.com", "wss://at432.trycloudflare.com", "", "", "wss://eem.example.org"]};
    ["AT432.inviteAddress", _ok, format ["with a route %1, https %2, share address per server %3", _p1 get "urls", _p2 get "urls", _r]] call EEM_fnc_atCheck;

    // AT433 - dialling a candidate dials THAT address. Until 0.7.1 fn_dockReach set it and
    // fn_menuConnect put the configured one back, so a server on 8091 was never found. Port 9 of this
    // PC answers nobody; the connection this game had is asked for again after.
    if ((!canSuspend) || {(missionNamespace getVariable ["EEM_joined", false]) isEqualTo true}) then {
        ["AT433.reachDialsItsAddress", false, "scheduled, out of a session only", "this run is in a session, or unscheduled"] call EEM_fnc_atCheck;
    } else {
        private _was = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
        private _mu = missionNamespace getVariable ["EEM_menuUrl", ""];
        private _lt = uiNamespace getVariable ["EEM_dockLastTry", []];
        private _cu433 = uiNamespace getVariable ["EEM_connUrl", ""];
        private _il433 = uiNamespace getVariable ["EEM_intentUrlLive", ""];
        private _rr = ["ws://127.0.0.1:9/v1/health", 3] call EEM_fnc_dockReach;
        private _dial = uiNamespace getVariable ["EEM_connUrl", ""];
        missionNamespace setVariable ["EEM_menuUrl", _mu];
        uiNamespace setVariable ["EEM_dockLastTry", _lt];
        // fn_dockReach closed the dead socket itself; the server in effect must not have moved.
        uiNamespace setVariable ["EEM_connUrl", _cu433];
        uiNamespace setVariable ["EEM_intentUrlLive", _il433];
        if (_was) then { [_mu] call EEM_fnc_menuConnect; };
        ["AT433.reachDialsItsAddress", (_dial isEqualTo "ws://127.0.0.1:9") && {(_rr select 0) isEqualTo false}, format ["dialled %1, answered %2", _dial, _rr select 0]] call EEM_fnc_atCheck;
    };

    // AT434 - what an Eden does when it comes back. [live, preview, record, switching, source].
    // The third row is 2026-12-18: an import on the same terrain, a record of the old session, a
    // click in the panel. It resumed the old session; the pending order has to win.
    _bad = [];
    {
        _r = (_x select 0) call EEM_fnc_resumePlan;
        if (!(_r isEqualTo (_x select 1))) then { _bad pushBack [_x select 0, _r]; };
    } forEach [
        [[true, false, true, false, "dock"], "none"], [[true, true, true, false, "scriptEnd"], "live"],
        [[false, false, true, true, "dock"], "fresh"], [[false, true, true, true, "dockLoad"], "fresh"], [[false, false, false, true, "missionNew"], "fresh"],
        [[true, false, true, true, "missionNew"], "apply"], [[true, false, true, true, "dock"], "none"],
        [[false, false, true, false, "dock"], "resume"], [[false, true, false, false, "configEnd"], "resume"], [[false, true, true, false, "dockLoad"], "resume"],
        [[false, false, true, false, "dockLoad"], "none"], [[false, false, false, false, "dock"], "none"], [[false, false, true, false, "missionNew"], "none"]
    ];
    ["AT434.resumePlan", (count _bad) == 0, format ["wrong: %1", _bad]] call EEM_fnc_atCheck;

    // AT435 - "on the way to another session" needs both the order and a departure of the last three
    // minutes: neither a launch order alone nor an old departure drops a preview's record.
    _r = [];
    isNil {
        private _svP = uiNamespace getVariable ["EEM_intentPending", false];
        private _svA = uiNamespace getVariable ["EEM_switchAt", -1000];
        {
            uiNamespace setVariable ["EEM_intentPending", _x select 0];
            uiNamespace setVariable ["EEM_switchAt", _x select 1];
            _r pushBack ([] call EEM_fnc_switching);
        } forEach [[true, diag_tickTime], [true, -1000], [false, diag_tickTime], [true, diag_tickTime - 200]];
        uiNamespace setVariable ["EEM_intentPending", _svP];
        uiNamespace setVariable ["EEM_switchAt", _svA];
    };
    ["AT435.switching", (_r select 0) && {!(_r select 1)} && {!(_r select 2)} && {!(_r select 3)}, format ["order and departure %1, order alone %2, departure alone %3, old departure %4", _r select 0, _r select 1, _r select 2, _r select 3]] call EEM_fnc_atCheck;

    // AT436 - a session file moved the session (mission.replaced, reason "import"). On main: a
    // question, and no follow on its own. In a branch: a note, no question. Without the terrain:
    // told, stays. In every case this Eden is detached and nothing is seeded.
    private _names = ["EEM_joined", "EEM_detached", "EEM_detachedWorld", "EEM_inbox", "EEM_worldWarn", "EEM_worldNote", "EEM_worldFollowAt", "EEM_worldFollowAuto", "EEM_seedPending", "EEM_clientId", "EEM_lastApplied", "EEM_missionChanged"];
    private _seen = [];
    // A terrain this game has, other than the one Eden is on (an import can name any installed one).
    private _other = ["Stratis", "Altis"] select ((toLower worldName) == "stratis");
    isNil {
        private _sv = [];
        { _sv pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
        private _lc = uiNamespace getVariable ["EEM_lcGraceUntil", -1];
        {
            missionNamespace setVariable ["EEM_detached", false];
            missionNamespace setVariable ["EEM_worldWarn", createHashMap];
            missionNamespace setVariable ["EEM_worldNote", ""];
            missionNamespace setVariable ["EEM_worldFollowAt", -1];
            missionNamespace setVariable ["EEM_seedPending", false];
            private _m = createHashMapFromArray [["kind", "mission.replaced"], ["reason", "import"], ["by", ""], ["byName", "AT436"], ["branch", _x select 2], ["head", 7], ["movedTo", _x select 0], ["world", [worldName, _x select 0] select (_x select 1)], ["worldChanged", _x select 1], ["requiredMods", []]];
            if (!((_x select 3) isEqualTo "")) then { _m set ["branchKept", _x select 3]; };
            [_m] call EEM_fnc_onMissionReplaced;
            _seen pushBack [
                missionNamespace getVariable ["EEM_detached", false],
                (missionNamespace getVariable ["EEM_detachedWorld", ""]) isEqualTo (_x select 0),
                (count (missionNamespace getVariable ["EEM_worldWarn", createHashMap])) > 0,
                ((missionNamespace getVariable ["EEM_worldNote", ""]) find (_x select 4)) >= 0 && {(_x select 4) != ""},
                (missionNamespace getVariable ["EEM_worldFollowAt", -1]) < 0,
                !((missionNamespace getVariable ["EEM_seedPending", false]) isEqualTo true)
            ];
        } forEach [[_other, true, "main", "", ""], [_other, false, "at436work", true, "at436work"], [_other, false, "at436gone", false, "at436gone"], ["AT436NoSuchWorld", true, "main", "", "AT436NoSuchWorld"]];
        { missionNamespace setVariable [_x select 0, _x select 1]; } forEach _sv;
        uiNamespace setVariable ["EEM_lcGraceUntil", _lc];
    };
    [] call EEM_fnc_dockRefresh;
    _ok = _seen isEqualTo [[true, true, true, false, true, true], [true, true, false, true, true, true], [true, true, false, true, true, true], [true, true, false, true, true, true]];
    ["AT436.importMovedQuestion", _ok, format ["[detached, on the new terrain, asked, note, no auto follow, no seed] main %1, branch %2, branch gone %3, terrain missing %4", _seen param [0, []], _seen param [1, []], _seen param [2, []], _seen param [3, []]]] call EEM_fnc_atCheck;

    // AT437 - what an import says: which entry was refused and why, never "Importing" nothing, and
    // the changes of deleted branches it left out.
    private _why = ["errSay", "bad-op", "operation #651: unknown type"] call EEM_fnc_sessImport;
    private _codes = ["bad-op", "bad-branch", "bad-snapshot", "bad-author", "bad-version", "digest-mismatch", "needs-base", "bad-world"];
    _bad = _codes select { (["errText", _x] call EEM_fnc_sessImport) isEqualTo (["imp.err.other", _x] call EEM_fnc_tr) };
    private _n = [
        ["name", createHashMapFromArray [["title", "AT437"], ["session", "sess_a"]]] call EEM_fnc_sessImport,
        ["name", createHashMapFromArray [["title", " "], ["session", "sess_a"], ["path", "C:\x\b.json"]]] call EEM_fnc_sessImport,
        ["name", createHashMapFromArray [["title", ""], ["path", "C:\x\b.json"]]] call EEM_fnc_sessImport
    ];
    private _d = ["dropped", createHashMapFromArray [["ops", 210], ["branches", ["at437old"]]]] call EEM_fnc_sessImport;
    _ok = ((_why find "#651") >= 0) && {(count _bad) == 0} && {_n isEqualTo ["AT437", "sess_a", "b.json"]} && {(_d find "210") >= 0} && {(_d find "at437old") >= 0} && {(["dropped", ""] call EEM_fnc_sessImport) isEqualTo ""};
    ["AT437.importWords", _ok, format ["refusal '%1', codes without a sentence %2, names %3, left out '%4'", _why, _bad, _n, _d]] call EEM_fnc_atCheck;

    // AT438 - replacing a session with a file of another terrain: only where the server can move a
    // session, and the question names the terrain. A server that cannot leaves nothing to confirm.
    _r = [];
    isNil {
        private _mv = ["EEM_sessionId", "EEM_joinCodeSid", "EEM_serverFeatures", "EEM_serverFeaturesUrl", "EEM_wsUp", "EEM_wsConfirmed", "EEM_detached"];
        private _sv = [];
        { _sv pushBack [_x, missionNamespace getVariable _x]; } forEach _mv;
        private _svC = uiNamespace getVariable ["EEM_dockConfirm", []];
        private _svI = uiNamespace getVariable ["EEM_imp", createHashMap];
        missionNamespace setVariable ["EEM_sessionId", "sess_at438"];
        missionNamespace setVariable ["EEM_joinCodeSid", "sess_at438"];
        missionNamespace setVariable ["EEM_wsUp", true];
        missionNamespace setVariable ["EEM_wsConfirmed", true];
        missionNamespace setVariable ["EEM_detached", false];
        missionNamespace setVariable ["EEM_serverFeaturesUrl", uiNamespace getVariable ["EEM_connUrl", ""]];
        {
            missionNamespace setVariable ["EEM_serverFeatures", _x select 0];
            uiNamespace setVariable ["EEM_dockConfirm", []];
            uiNamespace setVariable ["EEM_imp", createHashMapFromArray [["stage", "ready"], ["info", createHashMapFromArray [["title", "AT438"], ["world", _x select 1]]], ["plan", createHashMap]]];
            ["swapAsk"] call EEM_fnc_sessImport;
            private _q = uiNamespace getVariable ["EEM_dockConfirm", []];
            _r pushBack [_q param [0, ""], ((_q param [3, ""]) find "AT438World") >= 0, (uiNamespace getVariable ["EEM_imp", createHashMap]) getOrDefault ["moves", ""]];
        } forEach [[["sessionImport"], "AT438World"], [["sessionImport", "importWorld"], "AT438World"], [["sessionImport", "importWorld"], worldName]];
        uiNamespace setVariable ["EEM_dockConfirm", _svC];
        uiNamespace setVariable ["EEM_imp", _svI];
        { missionNamespace setVariable [_x select 0, _x select 1]; } forEach _sv;
    };
    if ((count (uiNamespace getVariable ["EEM_imp", createHashMap])) == 0) then { uiNamespace setVariable ["EEM_imp", nil]; };
    [] call EEM_fnc_dockRefresh;
    _ok = _r isEqualTo [["", false, ""], ["impSwapGo", true, "AT438World"], ["impSwapGo", false, ""]];
    ["AT438.replaceMovesAsked", _ok, format ["[question, names the terrain, moves] old server %1, 0.7.1 server %2, same terrain %3", _r param [0, []], _r param [1, []], _r param [2, []]]] call EEM_fnc_atCheck;
    true
