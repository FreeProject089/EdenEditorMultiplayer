    // "Host session" in one click: start the server bundled in @EEM on this PC when not connected,
    // connect to it, create a public or private session (the Host card's choice), copy the invite.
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
        private _vis = "public";
        private _up = ((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true) && {(missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true} && {(missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo true};
        if (_up) then { diag_log text format ["[EEM] dockHostLocal: already connected to %1, the session is created there", missionNamespace getVariable ["EEM_menuUrl", ""]]; };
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
            // 1. The server of this PC, whoever started it (the app or this game): found through
            // hosting.json, the game's own server and both local defaults, else started on the first
            // free port (fn_localEnsure). Never a second server beside the app's.
            uiNamespace setVariable ["EEM_dockFlow", (["dock.host.starting"] call EEM_fnc_tr)];
            _reach = [true, ""] call EEM_fnc_localEnsure;
            _url = _reach select 0;
            if (_url == "") then { _fail = _reach select 1; };
            if (_fail == "") then {
                _port = parseNumber ((_url splitString ":") select (((count (_url splitString ":")) - 1) max 0));
                diag_log text format ["[EEM] dockHostLocal: the server of this PC answers on %1", _url];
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
            // Public or private, as picked in the Host card (profile EEM_hostVisibility, public by default).
            _vis = profileNamespace getVariable ["EEM_hostVisibility", "public"];
            if (!(_vis in ["public", "private"])) then { _vis = "public"; };
            diag_log text format ["[EEM] dockHostLocal: creating a %1 session", _vis];
            _r = [_title, _vis, "", 8] call EEM_fnc_panelHost;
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
