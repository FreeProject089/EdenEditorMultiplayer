    // "Host session" in one click: start the server bundled in @EEM on this PC when not connected,
    // connect to it, create a public session, copy the invite.
    //   [title] call EEM_fnc_dockHostLocal  ->  true when the flow started
    // Scheduled (uiSleep, AGENTS.md §4.27); one flow at a time. Success is reported only when the
    // server answers session.created (§4.21); every exit leaves a trace (§4.7).
    // MODE (Hosting block, profile EEM_hostingMode): lan = the server of this PC; tunnel = the same,
    // then tunnel.start; shared = no local server, the session is created on EEM_hostingServerUrl.
    // PORT. server.start (hosting contract v1) picks the free port and answers it; THAT port is what
    // the game connects to and what the invite carries (fn_dockInvite reads EEM_menuUrl).
    params [["_title", "", [""]]];
    if ((uiNamespace getVariable ["EEM_dockFlow", ""]) != "") exitWith {
        [(["dock.flow.busy"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        diag_log "[EEM] dockHostLocal: a host or join flow is already running";
        false
    };
    if ((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) exitWith {
        [(["dock.host.inSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        diag_log "[EEM] dockHostLocal: already in a session, nothing started";
        false
    };
    uiNamespace setVariable ["EEM_dockFlow", (["dock.host.creating"] call EEM_fnc_tr)];
    uiNamespace setVariable ["EEM_dockFlowAt", diag_tickTime];
    [_title] spawn {
        params ["_title"];
        private _fail = "";
        private _t0 = 0;
        private _r = createHashMap;
        private _d = createHashMap;
        private _url = "";
        private _port = 8090;
        private _reach = [];
        private _up = ((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true) && {(missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true} && {(missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo true};
        if (_up) then { diag_log text format ["[EEM] dockHostLocal: already connected to %1, the session is created there", missionNamespace getVariable ["EEM_menuUrl", ""]]; };
        // The mode picked in the Hosting block (fn_hostingState): lan | tunnel | shared.
        private _hm = profileNamespace getVariable ["EEM_hostingMode", "lan"];
        if (!(_hm in ["lan", "tunnel", "shared"])) then { _hm = "lan"; };
        diag_log text format ["[EEM] dockHostLocal: hosting mode %1", _hm];
        if ((!_up) && {_hm == "shared"}) then {
            // Another server: no server on this PC, the session is created there.
            _up = true;
            _url = profileNamespace getVariable ["EEM_hostingServerUrl", ""];
            if (!(_url isEqualType "")) then { _url = ""; };
            if (_url == "") then { _fail = ["dock.hs.shared.none"] call EEM_fnc_tr; };
            if (_fail == "") then {
                _r = [createHashMapFromArray [["url", _url]]] call EEM_fnc_actServerSet;
                if (!((_r getOrDefault ["ok", false]) isEqualTo true)) then { _fail = _r getOrDefault ["message", "server address refused"]; };
            };
            if (_fail == "") then {
                uiNamespace setVariable ["EEM_dockFlow", (["dock.host.connecting", _url] call EEM_fnc_tr)];
                _reach = [_url, 15] call EEM_fnc_dockReach;
                if (!((_reach select 0) isEqualTo true)) then { _fail = ["dock.conn.fail", _url] call EEM_fnc_tr; };
            };
        };
        if (!_up) then {
            // 1. The server of this PC: reuse it when it already runs, else start it on a free port.
            uiNamespace setVariable ["EEM_dockFlow", (["dock.host.starting"] call EEM_fnc_tr)];
            if (isNil "EEM_fnc_localServer") then { _fail = "no local server in this build"; };
            if (_fail == "") then {
                _r = [createHashMapFromArray [["op", "status"]]] call EEM_fnc_localServer;
                _d = _r getOrDefault ["data", createHashMap];
                if (!(_d isEqualType createHashMap)) then { _d = createHashMap; };
                diag_log text format ["[EEM] dockHostLocal: this game's server is %1 (port %2)", _d getOrDefault ["state", "?"], _d getOrDefault ["port", 0]];
            };
            // server.start with no port: the extension picks the first free port from 8090 (a busy
            // port moves to the next one, or the answer is error:no-free-port) and answers it:
            // "starting|<port>|<pid>", "already|...", or "attached|<port>|<pid>|app|game|other" when
            // an EEM server already answers there. THAT port is the one used.
            private _hc = ["none", [], ""];
            if ((_fail == "") && {!((_d getOrDefault ["state", "stopped"]) in ["running", "starting"])}) then {
                _hc = ["server.start", []] call EEM_fnc_hostingCall;
                diag_log text format ["[EEM] dockHostLocal: server.start -> %1", _hc select 2];
                if ((_hc select 0) == "none") then { _fail = ["dock.hs.na"] call EEM_fnc_tr; };
                if ((_hc select 0) == "error") then { _fail = ["err", (_hc select 1) select 0, "server", 8090] call EEM_fnc_hostingState; };
                if ((_fail == "") && {(count (_hc select 1)) > 1} && {(parseNumber ((_hc select 1) select 1)) > 0}) then {
                    _port = parseNumber ((_hc select 1) select 1);
                    _d = createHashMapFromArray [["state", "starting"], ["port", _port], ["url", format ["ws://127.0.0.1:%1", _port]]];
                    // A server that already answers: nothing to wait for (dockReach below proves it).
                    if (((_hc select 1) select 0) in ["attached", "already"]) then { _d set ["state", "running"]; };
                    diag_log text format ["[EEM] dockHostLocal: the server answers on port %1 (%2)", _port, (_hc select 1) select 0];
                };
                if ((_fail == "") && {(_d getOrDefault ["port", 0]) <= 0}) then { _fail = "the server of this PC reported no port"; };
            };
            _t0 = diag_tickTime;
            while { (_fail == "") && {(_d getOrDefault ["state", ""]) != "running"} && {(diag_tickTime - _t0) < 30} } do {
                uiSleep 1;
                _r = [createHashMapFromArray [["op", "status"]]] call EEM_fnc_localServer;
                _d = _r getOrDefault ["data", createHashMap];
                if (!(_d isEqualType createHashMap)) then { _d = createHashMap; };
                if ((_d getOrDefault ["state", ""]) == "exited") then { _fail = "the server of this PC stopped right after starting (see the RPT)"; };
            };
            if ((_fail == "") && {(_d getOrDefault ["state", ""]) != "running"}) then { _fail = ["dock.flow.timeout", 30] call EEM_fnc_tr; };
            // 2. Point at the port the server REALLY listens on, save it, wait for the socket.
            if (_fail == "") then {
                _url = _d getOrDefault ["url", ""];
                if (_url == "") then { _fail = "the server of this PC reported no port"; };
            };
            if (_fail == "") then {
                _r = [createHashMapFromArray [["url", _url]]] call EEM_fnc_actServerSet;
                if (!((_r getOrDefault ["ok", false]) isEqualTo true)) then { _fail = _r getOrDefault ["message", "server address refused"]; };
            };
            if (_fail == "") then {
                uiNamespace setVariable ["EEM_dockFlow", (["dock.host.connecting", _url] call EEM_fnc_tr)];
                _reach = [_url, 15] call EEM_fnc_dockReach;
                if (!((_reach select 0) isEqualTo true)) then { _fail = ["dock.conn.fail", _url] call EEM_fnc_tr; };
            };
        };
        // 2b. Tunnel mode: start the tunnel now; it comes up while the session is created, and the
        // invite puts its URL first once it is up (hosting.invite, fn_hostingState). A tunnel that
        // cannot start is said as a sentence with its fix and does not stop the LAN session.
        if ((_fail == "") && {_hm == "tunnel"}) then {
            private _tr = ["tunnel.start", []] call EEM_fnc_hostingCall;
            diag_log text format ["[EEM] dockHostLocal: tunnel.start -> %1", _tr select 2];
            uiNamespace setVariable ["EEM_hostingActAt", diag_tickTime];
            if ((_tr select 0) == "error") then { [(["err", (_tr select 1) select 0, "tunnel", _port] call EEM_fnc_hostingState), 2] call EEM_fnc_dockNote; };
            if ((_tr select 0) == "none") then { [(["dock.hs.na"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
        };
        // 3. Create the session; the answer (session.created) sets EEM_joinCodeSid.
        if (_fail == "") then {
            uiNamespace setVariable ["EEM_dockFlow", (["dock.host.creating"] call EEM_fnc_tr)];
            if (_title == "") then { _title = format ["%1 - %2", profileName, worldName]; };
            missionNamespace setVariable ["EEM_joinCodeSid", ""];
            missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
            _r = [_title, "public", "", 8] call EEM_fnc_panelHost;
            if (!((_r getOrDefault ["ok", false]) isEqualTo true)) then { _fail = _r getOrDefault ["msg", "session.create refused"]; };
        };
        if (_fail == "") then {
            _t0 = diag_tickTime;
            waitUntil { uiSleep 0.5; ((missionNamespace getVariable ["EEM_joinCodeSid", ""]) != "") || {(diag_tickTime - _t0) > 15} };
            if ((missionNamespace getVariable ["EEM_joinCodeSid", ""]) == "") then { _fail = ["dock.flow.timeout", 15] call EEM_fnc_tr; };
        };
        uiNamespace setVariable ["EEM_dockFlow", ""];
        if (_fail != "") exitWith {
            diag_log text format ["[EEM] dockHostLocal: failed: %1", _fail];
            [(["dock.host.fail", _fail] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
        };
        diag_log text format ["[EEM] dockHostLocal: session %1 created on %2", missionNamespace getVariable ["EEM_joinCodeSid", ""], missionNamespace getVariable ["EEM_menuUrl", ""]];
        // fn_dockTap already copied the invite and said so when session.created arrived.
        [0] call EEM_fnc_dockTab;
    };
    true
