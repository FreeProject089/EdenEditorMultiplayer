    // The dock's Hosting block (Session page): what this PC hosts and what to share.
    //   ["poll"] call EEM_fnc_hostingState            frame pump: reads the hosting state at most once
    //                                                 a second while something starts, every 5 s else
    //   ["view", state, mode] call EEM_fnc_hostingState  ->  HashMap of what the block shows (PURE:
    //                                                 no extension call, no variable written; the
    //                                                 autotest drives it with made-up states)
    //   ["err", code, what, port] call ...           ->  the sentence for an error code, with its fix
    //   ["mode", lan|tunnel|shared] call ...         ->  the mode's display name
    //   ["clear", why] call EEM_fnc_hostingState     the session this game wrote into hosting.json is over
    //                                                 (left, host gone, back on the main menu): cleared now,
    //                                                 not at the next poll, which does not run out of Eden
    //   ["act", id, text] call EEM_fnc_hostingState   dock buttons: mode | modeSet (text = lan|tunnel|shared) | shared | sharedGo | server | tunnel
    // Every extension call goes through EEM_fnc_hostingCall (contract v1); an answer this build does
    // not know reads as "not available" and the block says so instead of guessing.
    // State (uiNamespace "EEM_hosting", survives an Eden preview): avail, owner, srv, port, lan,
    // tun, turl, terr, towner, shared, invite, mode.
    params [["_mode", "", [""]], ["_a1", "", ["", createHashMap]], ["_a2", "", [""]], ["_a3", 0, [0]]];
    private _st = createHashMap;
    private _r = [];
    private _v = createHashMap;
    private _t = "";
    private _k = "";
    private _nl = toString [10];

    // ["mode", "lan" | "tunnel" | "shared"] -> the mode's name (keys written out for tools/i18n.test.mjs).
    if (_mode == "mode") exitWith {
        _t = ["dock.hs.mode.lan"] call EEM_fnc_tr;
        if (_a1 isEqualTo "tunnel") then { _t = ["dock.hs.mode.tunnel"] call EEM_fnc_tr; };
        if (_a1 isEqualTo "shared") then { _t = ["dock.hs.mode.shared"] call EEM_fnc_tr; };
        _t
    };

    if (_mode == "err") exitWith {
        // _a1 = code (string), _a2 = "server" | "tunnel", _a3 = port
        _k = _a1;
        if (!(_k isEqualType "")) then { _k = "unknown"; };
        private _what = ["dock.hs.w.server"] call EEM_fnc_tr;
        if (_a2 == "tunnel") then { _what = ["dock.hs.w.tunnel"] call EEM_fnc_tr; };
        private _port = _a3;
        if (_port <= 0) then { _port = 8090; };
        private _num = "";
        if ((_k select [0, 6]) == "spawn-") then { _num = _k select [6]; _k = "spawn"; };
        if ((_k select [0, 4]) == "job-") then { _num = _k select [4]; _k = "job"; };
        _t = ["dock.hs.err.other", _what, _a1] call EEM_fnc_tr;
        if (_k == "not-installed") then { _t = ["dock.hs.err.notInstalled", _port] call EEM_fnc_tr; };
        if (_k == "no-server") then { _t = ["dock.hs.err.noServer"] call EEM_fnc_tr; };
        if (_k == "hash-mismatch") then { _t = ["dock.hs.err.hash"] call EEM_fnc_tr; };
        if (_k == "no-pin") then { _t = ["dock.hs.err.noPin", _port] call EEM_fnc_tr; };
        if (_k == "no-free-port") then { _t = ["dock.hs.err.noPort"] call EEM_fnc_tr; };
        if (_k == "no-server-binary") then { _t = ["dock.hs.err.noBinary"] call EEM_fnc_tr; };
        if (_k == "bad-port") then { _t = ["dock.hs.err.badPort"] call EEM_fnc_tr; };
        if (_k == "bad-url") then { _t = ["dock.hs.err.badUrl"] call EEM_fnc_tr; };
        if (_k == "bad-mode") then { _t = ["dock.hs.err.other", _what, _a1] call EEM_fnc_tr; };
        if (_k == "not-owner") then { _t = ["dock.hs.byApp", _what] call EEM_fnc_tr; };
        if (_k == "not-owner-game") then { _t = ["dock.hs.byGame"] call EEM_fnc_tr; };
        if (_k == "exited") then { _t = ["dock.hs.err.exited", _what, _port] call EEM_fnc_tr; };
        if (_k == "timeout") then { _t = ["dock.hs.err.timeout", _port] call EEM_fnc_tr; };
        if (_k == "spawn") then { _t = ["dock.hs.err.spawn", _what, _num] call EEM_fnc_tr; };
        // 1450 is ERROR_NO_SYSTEM_RESOURCES: the DLL already tried again. First seen with BattlEye on, so that comes first.
        if (_k == "spawn" && {_num == "1450"}) then { _t = ["dock.hs.err.spawnRes", _what, _num] call EEM_fnc_tr; };
        if (_k == "job") then { _t = ["dock.hs.err.job", _what, _num] call EEM_fnc_tr; };
        if (_k == "none") then { _t = ["dock.hs.na"] call EEM_fnc_tr; };
        _t
    };

    if (_mode == "view") exitWith {
        _st = _a1;
        if (!(_st isEqualType createHashMap)) then { _st = createHashMap; };
        private _hm = _a2;
        if (!(_hm in ["lan", "tunnel", "shared"])) then { _hm = "lan"; };
        private _avail = (_st getOrDefault ["avail", false]) isEqualTo true;
        private _owner = _st getOrDefault ["owner", ""];
        private _srv = _st getOrDefault ["srv", "stopped"];
        private _port = _st getOrDefault ["port", 0];
        private _tun = _st getOrDefault ["tun", "stopped"];
        private _towner = _st getOrDefault ["towner", _owner];
        private _invite = _st getOrDefault ["invite", []];
        private _shared = _st getOrDefault ["shared", ""];
        if (!(_port isEqualType 0)) then { _port = 0; };
        if (!(_invite isEqualType [])) then { _invite = []; };
        if (!(_shared isEqualType "")) then { _shared = ""; };
        private _srvApp = (_owner isEqualTo "app") && {_srv in ["starting", "running"]};
        private _tunApp = (_towner isEqualTo "app") && {_tun in ["starting", "up"]};
        private _lines = [];
        // 1. The state line(s).
        if (_hm == "shared") then {
            if (_shared == "") then { _lines pushBack (["dock.hs.shared.none"] call EEM_fnc_tr); } else { _lines pushBack (["dock.hs.shared.line", _shared] call EEM_fnc_tr); };
        } else {
            _k = "dock.hs.srv.stopped";
            if (_srv == "starting") then { _k = "dock.hs.srv.starting"; };
            if (_srv == "running") then { _k = "dock.hs.srv.running"; };
            if (_srvApp) then { _k = "dock.hs.srv.app"; };
            if ((_owner isEqualTo "other") && {_srv == "running"}) then { _k = "dock.hs.srv.other"; };
            _lines pushBack ([_k, _port] call EEM_fnc_tr);
            if (_hm == "tunnel") then {
                _k = "dock.hs.tun.stopped";
                if (_tun == "starting") then { _k = "dock.hs.tun.starting"; };
                if (_tun == "up") then { _k = "dock.hs.tun.up"; };
                if (_tun == "failed") then { _k = "dock.hs.tun.failed"; };
                if (_tunApp) then { _k = "dock.hs.tun.app"; };
                _lines pushBack ([_k] call EEM_fnc_tr);
            };
        };
        if (!_avail) then { _lines pushBack (["dock.hs.na"] call EEM_fnc_tr); };
        // 2. Addresses to share, best first (the extension orders them: tunnel, shared, LAN).
        if ((count _invite) > 0) then {
            _lines pushBack (["dock.hs.addrs", (_invite select [0, 3]) joinString "  "] call EEM_fnc_tr);
        } else {
            if (_avail) then { _lines pushBack (["dock.hs.addrs.none"] call EEM_fnc_tr); };
        };
        // 3. A tunnel that failed says why, with its fix.
        private _terr = _st getOrDefault ["terr", ""];
        if ((_hm == "tunnel") && {_tun == "failed"} && {_terr isEqualType ""} && {_terr != ""}) then {
            _lines pushBack (["err", _terr, "tunnel", _port] call EEM_fnc_hostingState);
        };
        // 4. The buttons: label, enabled, and why not.
        private _srvLabel = ["dock.hs.btn.srvStart"] call EEM_fnc_tr;
        if (_srv in ["starting", "running"]) then { _srvLabel = ["dock.hs.btn.srvStop"] call EEM_fnc_tr; };
        private _tunLabel = ["dock.hs.btn.tunStart"] call EEM_fnc_tr;
        if (_tun in ["starting", "up"]) then { _tunLabel = ["dock.hs.btn.tunStop"] call EEM_fnc_tr; };
        private _why = "";
        if (_srvApp) then { _why = ["dock.hs.byApp", ["dock.hs.w.server"] call EEM_fnc_tr] call EEM_fnc_tr; };
        if (_tunApp && {_hm == "tunnel"}) then { _why = ["dock.hs.byApp", ["dock.hs.w.tunnel"] call EEM_fnc_tr] call EEM_fnc_tr; };
        if (_why != "") then { _lines pushBack _why; };
        _v set ["line", _lines joinString _nl];
        _v set ["lines", count _lines];
        _v set ["srvLabel", _srvLabel];
        _v set ["srvEnable", _avail && {!_srvApp}];
        _v set ["tunLabel", _tunLabel];
        // A tunnel needs the server: Start tunnel waits for it, Stop tunnel never does.
        _v set ["tunEnable", _avail && {!_tunApp} && {(_tun in ["starting", "up"]) || {_srv in ["starting", "running"]}}];
        // The mode's own name: the section label already says HOSTING (a prefix would not fit).
        _v set ["modeLabel", ["mode", _hm] call EEM_fnc_hostingState];
        _v set ["hx", _avail];
        _v set ["hmTunnel", _hm == "tunnel"];
        _v set ["hmShared", _hm == "shared"];
        _v set ["why", _why];
        _v
    };

    if (_mode == "clear") exitWith {
        // Only what this game pushed: a session the app wrote itself is not this game's to clear.
        private _was = uiNamespace getVariable ["EEM_hostingSessSent", ["", "", ""]];
        if (!(_was isEqualType []) || {_was isEqualTo ["", "", ""]}) exitWith { false };
        _r = ["hosting.session", ["", "", ""]] call EEM_fnc_hostingCall;
        uiNamespace setVariable ["EEM_hostingSessSent", ["", "", ""]];
        diag_log text format ["[EEM] hostingState: hosting.session cleared (%1, was %2) -> %3", _a1, _was select 0, _r select 2];
        true
    };

    if (_mode == "poll") exitWith {
        // Nothing while the autotest runs: no extension call, no EEM_shareUrl change, and its fake
        // sessions (sess_at65...) never reach hosting.json and the EEM app (same rule as the dry
        // sends of fn_extCall).
        private _dryAt = missionNamespace getVariable ["EEM_atDrySendAt", -1];
        if ((_dryAt isEqualType 0) && {_dryAt >= 0} && {(diag_tickTime - _dryAt) < 600}) exitWith {
            if (!((uiNamespace getVariable ["EEM_hostingDryLogged", false]) isEqualTo true)) then {
                uiNamespace setVariable ["EEM_hostingDryLogged", true];
                diag_log "[EEM] hostingState: autotest running, hosting poll paused (no extension call, no hosting.session)";
            };
            false
        };
        uiNamespace setVariable ["EEM_hostingDryLogged", false];
        private _now = diag_tickTime;
        _st = uiNamespace getVariable ["EEM_hosting", createHashMap];
        if (!(_st isEqualType createHashMap)) then { _st = createHashMap; };
        private _busy = ((_st getOrDefault ["srv", ""]) == "starting") || {((_st getOrDefault ["tun", ""]) == "starting")} || {(_now - (uiNamespace getVariable ["EEM_hostingActAt", -100])) < 15};
        private _every = 5;
        if (_busy) then { _every = 1; };
        if ((_now - (uiNamespace getVariable ["EEM_hostingPollAt", -100])) < _every) exitWith { false };
        uiNamespace setVariable ["EEM_hostingPollAt", _now];
        private _n = createHashMap;
        _n set ["mode", profileNamespace getVariable ["EEM_hostingMode", "lan"]];
        _r = ["hosting.read", []] call EEM_fnc_hostingCall;
        private _j = createHashMap;
        // "{}" (nothing started yet, or a stale owner) is a build WITH hosting: avail, all stopped.
        private _hasHosting = (_r select 0) == "ok";
        if (_hasHosting) then {
            private _pj = [_r select 2] call EEM_fnc_jsonParse;
            if (!isNil "_pj") then { if (_pj isEqualType createHashMap) then { _j = _pj; }; };
        };
        if (_hasHosting) then {
            private _sv = _j getOrDefault ["server", createHashMap];
            private _tv = _j getOrDefault ["tunnel", createHashMap];
            private _sh = _j getOrDefault ["shared", createHashMap];
            if (!(_sv isEqualType createHashMap)) then { _sv = createHashMap; };
            if (!(_tv isEqualType createHashMap)) then { _tv = createHashMap; };
            if (!(_sh isEqualType createHashMap)) then { _sh = createHashMap; };
            _n set ["avail", true];
            _n set ["owner", _j getOrDefault ["owner", ""]];
            _n set ["towner", _j getOrDefault ["owner", ""]];
            _n set ["srv", _sv getOrDefault ["state", "stopped"]];
            _n set ["port", _sv getOrDefault ["port", 0]];
            _n set ["lan", _sv getOrDefault ["lanAddrs", []]];
            _n set ["tun", _tv getOrDefault ["state", "stopped"]];
            _n set ["turl", [_tv getOrDefault ["url", ""]] call EEM_fnc_urlNormal];
            _n set ["terr", _tv getOrDefault ["error", ""]];
            // Files written before 0.7.1 can carry a route after the address (/v1/health).
            _n set ["shared", [_sh getOrDefault ["url", ""]] call EEM_fnc_urlNormal];
            _r = ["hosting.invite", []] call EEM_fnc_hostingCall;
            if ((_r select 0) == "ok") then {
                private _cl = [];
                { private _iu = [_x] call EEM_fnc_urlNormal; if ([_iu] call EEM_fnc_urlValid) then { _cl pushBackUnique _iu; }; } forEach (_r select 1);
                _n set ["invite", _cl];
            };
        } else {
            // A build without hosting.*: the game's own server state, as fn_localServer reads it.
            _n set ["avail", false];
            _r = ["server.status", []] call EEM_fnc_hostingCall;
            if ((_r select 0) == "ok") then {
                private _p = _r select 1;
                _n set ["srv", "stopped"];
                if ((_p select 0) in ["running", "starting"]) then { _n set ["srv", "starting"]; };
                if (((_p select 0) == "running") && {(count _p) > 3} && {(_p select 3) == "healthy"}) then { _n set ["srv", "running"]; };
                if ((count _p) > 1) then { _n set ["port", parseNumber (_p select 1)]; };
                _n set ["owner", "game"];
                // 5th field "attached:<app|game|other>": a server this game did not start answers on
                // the port. Its owner is said, so Stop is not offered on someone else's server.
                if ((count _p) > 4) then {
                    if (((_p select 4) select [0, 9]) == "attached:") then { _n set ["owner", (_p select 4) select [9]]; };
                };
            };
            _n set ["shared", profileNamespace getVariable ["EEM_hostingServerUrl", ""]];
        };
        // Changes only are logged (the poll runs every second while something starts).
        private _sig = str [_n getOrDefault ["avail", false], _n getOrDefault ["owner", ""], _n getOrDefault ["srv", ""], _n getOrDefault ["port", 0], _n getOrDefault ["tun", ""], _n getOrDefault ["turl", ""], _n getOrDefault ["terr", ""], _n getOrDefault ["invite", []]];
        if (!(_sig isEqualTo (uiNamespace getVariable ["EEM_hostingSig", ""]))) then {
            uiNamespace setVariable ["EEM_hostingSig", _sig];
            diag_log text format ["[EEM] hostingState: avail=%1 owner=%2 server=%3 port=%4 tunnel=%5 url=%6 error=%7 invite=%8", _n getOrDefault ["avail", false], _n getOrDefault ["owner", ""], _n getOrDefault ["srv", ""], _n getOrDefault ["port", 0], _n getOrDefault ["tun", ""], _n getOrDefault ["turl", ""], _n getOrDefault ["terr", ""], _n getOrDefault ["invite", []]];
            // A tunnel that just failed is said once, as a sentence with its fix.
            if (((_n getOrDefault ["tun", ""]) == "failed") && {((_st getOrDefault ["tun", ""]) != "failed")} && {(_n getOrDefault ["terr", ""]) != ""}) then {
                [(["err", _n getOrDefault ["terr", ""], "tunnel", _n getOrDefault ["port", 0]] call EEM_fnc_hostingState), 2] call EEM_fnc_dockNote;
            };
        };
        uiNamespace setVariable ["EEM_hosting", _n];
        // The invite's first address is what Copy invite carries (fn_dockInvite reads EEM_shareUrl).
        private _inv = _n getOrDefault ["invite", []];
        if (((count _inv) > 0) && {!((_inv select 0) isEqualTo (missionNamespace getVariable ["EEM_shareUrl", ""]))}) then {
            missionNamespace setVariable ["EEM_shareUrl", _inv select 0];
            diag_log text format ["[EEM] hostingState: share address now %1", _inv select 0];
        };
        // The session the app shows (hosting.session): pushed on create, join and leave.
        private _sid = call EEM_fnc_actSid;
        if (!((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)) then { _sid = ""; };
        private _code = "";
        if ((_sid != "") && {((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid)}) then { _code = missionNamespace getVariable ["EEM_joinCode", ""]; };
        // A member's code, kept current by lobby.state after a kick (fn_lobbyCode).
        if ((_sid != "") && {_code isEqualTo ""}) then { _code = ["code", _sid] call EEM_fnc_dockInvite; };
        private _title = missionNamespace getVariable ["EEM_sessionTitle", ""];
        if ((!(_title isEqualType "")) || {_sid == ""}) then { _title = ""; };
        if (!(_code isEqualType "")) then { _code = ""; };
        private _sess = [_sid, _code, _title];
        if ((_n getOrDefault ["avail", false]) && {!(_sess isEqualTo (uiNamespace getVariable ["EEM_hostingSessSent", ["", "", ""]]))}) then {
            _r = ["hosting.session", _sess] call EEM_fnc_hostingCall;
            uiNamespace setVariable ["EEM_hostingSessSent", _sess];
            // The join code is not logged: it opens a private session.
            diag_log text format ["[EEM] hostingState: hosting.session %1 (code %2) -> %3", _sid, ["none", "set"] select (_code != ""), _r select 2];
        };
        true
    };

    // The mode picked decides the server too: "Another server" goes to the address kept for it (asked
    // when there is none), "this PC" leaves a server elsewhere. Out of a session only.
    if (_mode == "follow") exitWith {
        if ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) exitWith { diag_log "[EEM] hostingState: in a session, the server stays"; false };
        private _here = (([] call EEM_fnc_serverUrl) find "://127.0.0.1") >= 0;
        if (_a1 isEqualTo "shared") exitWith {
            _t = [profileNamespace getVariable ["EEM_hostingServerUrl", ""]] call EEM_fnc_urlNormal;
            if (_t == "") exitWith { ["act", "shared"] call EEM_fnc_hostingState };
            ["go", _t] call EEM_fnc_srvPick
        };
        if (_here) exitWith { true };
        ["go", ""] call EEM_fnc_srvPick
    };

    if (_mode == "act") exitWith {
        uiNamespace setVariable ["EEM_hostingActAt", diag_tickTime];
        uiNamespace setVariable ["EEM_hostingPollAt", -100];
        _st = uiNamespace getVariable ["EEM_hosting", createHashMap];
        if (!(_st isEqualType createHashMap)) then { _st = createHashMap; };
        private _hm = profileNamespace getVariable ["EEM_hostingMode", "lan"];
        if (!(_hm in ["lan", "tunnel", "shared"])) then { _hm = "lan"; };
        private _port = _st getOrDefault ["port", 0];
        if (!(_port isEqualType 0)) then { _port = 0; };
        private _id = _a1;
        if (!(_id isEqualType "")) then { _id = ""; };
        if (_id == "mode") exitWith {
            _k = ["tunnel", "shared", "lan"] select (["lan", "tunnel", "shared"] find _hm);
            profileNamespace setVariable ["EEM_hostingMode", _k];
            saveProfileNamespace;
            _r = ["hosting.mode", [_k, profileNamespace getVariable ["EEM_hostingServerUrl", ""]]] call EEM_fnc_hostingCall;
            diag_log text format ["[EEM] hostingState: mode %1 -> %2 (%3)", _hm, _k, _r select 2];
            [(["dock.hs.mode", ["mode", _k] call EEM_fnc_hostingState] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            ["follow", _k] call EEM_fnc_hostingState;
            true
        };
        // The three radio rows of the Host card: set one mode directly (no cycling).
        if (_id == "modeSet") exitWith {
            _k = _a2;
            if (!(_k isEqualType "")) then { _k = ""; };
            if (!(_k in ["lan", "tunnel", "shared"])) exitWith {
                diag_log text format ["[EEM] hostingState: modeSet %1 is not a mode, nothing changed", _k];
                false
            };
            profileNamespace setVariable ["EEM_hostingMode", _k];
            saveProfileNamespace;
            _r = ["hosting.mode", [_k, profileNamespace getVariable ["EEM_hostingServerUrl", ""]]] call EEM_fnc_hostingCall;
            diag_log text format ["[EEM] hostingState: mode %1 -> %2 (%3)", _hm, _k, _r select 2];
            [(["dock.hs.modeSet", ["mode", _k] call EEM_fnc_hostingState] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            ["follow", _k] call EEM_fnc_hostingState;
            true
        };
        if (_id == "shared") exitWith {
            [(["dock.hs.sharedTitle"] call EEM_fnc_tr), (["dock.hs.sharedHint"] call EEM_fnc_tr), (profileNamespace getVariable ["EEM_hostingServerUrl", ""]), "hostSharedGo"] call EEM_fnc_dockPrompt;
            true
        };
        if (_id == "sharedGo") exitWith {
            // An empty box changes nothing: "Another server" needs an address.
            if (([_a2] call EEM_fnc_urlNormal) == "") exitWith {
                diag_log "[EEM] hostingState: no shared address typed, nothing changed";
                [(["err", "bad-url", "server", 0] call EEM_fnc_hostingState), 2] call EEM_fnc_dockNote;
                false
            };
            // The same path as Server address: kept once, connected to, used by everything.
            ["go", _a2] call EEM_fnc_srvPick
        };
        if (_id == "server") exitWith {
            private _srv = _st getOrDefault ["srv", "stopped"];
            if (_srv in ["starting", "running"]) then {
                _r = ["server.stop", []] call EEM_fnc_hostingCall;
            } else {
                _r = ["server.start", []] call EEM_fnc_hostingCall;
            };
            diag_log text format ["[EEM] hostingState: server button (%1) -> %2", _srv, _r select 2];
            if ((_r select 0) == "none") exitWith {
                [(["dock.hs.na"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
                false
            };
            if ((_r select 0) == "error") exitWith {
                [(["err", (_r select 1) select 0, "server", _port] call EEM_fnc_hostingState), 2] call EEM_fnc_dockNote;
                false
            };
            _k = (_r select 1) select 0;
            if (_k in ["starting", "already"]) then { [(["dock.hs.srv.starting", (_r select 1) param [1, ""]] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
            // One server, two doors: whatever port the server this button found or started really
            // uses (the app's on 8091, a free port after 8090) becomes the address this game dials,
            // when the game was pointed at this PC at all. A remote address is never replaced.
            if ((_k in ["attached", "starting", "already"]) && {(count (_r select 1)) > 1}) then {
                private _pp = parseNumber ((_r select 1) select 1);
                private _cu = toLower ([] call EEM_fnc_serverUrl);
                private _lu = format ["ws://127.0.0.1:%1", _pp];
                if ((_pp > 0) && {((_cu find "://127.0.0.1") >= 0) || {(_cu find "://localhost") >= 0}} && {!(_cu isEqualTo _lu)}) then {
                    profileNamespace setVariable ["EEM_serverUrl", _lu];
                    saveProfileNamespace;
                    uiNamespace setVariable ["EEM_intentUrlLive", ""];
                    if (!((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true)) then { missionNamespace setVariable ["EEM_menuUrl", _lu]; };
                    diag_log text format ["[EEM] hostingState: this PC's server is on %1 (%2), the game now dials it instead of %3", _lu, _k, _cu];
                };
            };
            // attached|<port>|<pid>|app|game|other: an EEM server already answers on that port.
            if (_k == "attached") then {
                _t = ["dock.hs.srv.app", (_r select 1) param [1, ""]] call EEM_fnc_tr;
                if (((_r select 1) param [3, ""]) in ["game", "other"]) then { _t = ["dock.hs.srv.other", (_r select 1) param [1, ""]] call EEM_fnc_tr; };
                [_t] call EEM_fnc_dockNote;
            };
            // server.stop answers "stopping|<port>|<pid>" while the extension stops it off the game thread
            // (the poll then shows it stopped), "not-running" when there was nothing to stop, "ok" from an
            // older DLL; "error:not-owner|app" is handled above.
            if (_k == "stopping") then { [(["act.localReq", "stop"] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
            if (_k in ["ok", "not-running"]) then { [(["dock.hs.srv.stopped", 0] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
            true
        };
        if (_id == "tunnel") exitWith {
            private _tun = _st getOrDefault ["tun", "stopped"];
            if (_tun in ["starting", "up"]) then {
                _r = ["tunnel.stop", []] call EEM_fnc_hostingCall;
            } else {
                _r = ["tunnel.start", []] call EEM_fnc_hostingCall;
            };
            diag_log text format ["[EEM] hostingState: tunnel button (%1) -> %2", _tun, _r select 2];
            if ((_r select 0) == "none") exitWith {
                [(["dock.hs.na"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
                false
            };
            if ((_r select 0) == "error") exitWith {
                [(["err", (_r select 1) select 0, "tunnel", _port] call EEM_fnc_hostingState), 2] call EEM_fnc_dockNote;
                false
            };
            _k = (_r select 1) select 0;
            if (_k in ["starting", "already"]) then { [(["dock.hs.tun.starting"] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
            if (_k == "attached") then { [(["dock.hs.tun.app"] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
            if (_k in ["stopped", "not-running"]) then { [(["dock.hs.tun.stopped"] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
            true
        };
        diag_log text format ["[EEM] hostingState: unknown action %1, nothing done", _id];
        false
    };
    diag_log text format ["[EEM] hostingState: unknown mode %1", _mode];
    false
