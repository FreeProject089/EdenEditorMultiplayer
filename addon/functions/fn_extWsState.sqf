    // The real state of the websocket, polled at most once a second.
    //   [] call EEM_fnc_extWsState  ->  true when the websocket is (or may be) up
    // "connect" answers ok as soon as its thread starts, so EEM_connected only means
    // "transport started" (AGENTS.md 4.21). The extension's "state" answers
    // "up|<queued>|<reason>", and this keeps in step:
    //   EEM_wsUp         false only when the extension says down/stopped
    //   EEM_wsConfirmed  true once the socket was seen up (intentApply waits on it)
    //   EEM_wsErr        the extension's last reason, shown to the user
    // An older DLL without "state" answers a usage string, treated as up.
    private _now = diag_tickTime;
    private _last = missionNamespace getVariable ["EEM_wsStateAt", -10];
    if ((_now - _last) < 1) exitWith { missionNamespace getVariable ["EEM_wsUp", true] };
    missionNamespace setVariable ["EEM_wsStateAt", _now];
    private _r = "EEM" callExtension ["state", []];
    private _raw = "";
    if (_r isEqualType []) then {
        if ((count _r) > 0) then { _raw = _r select 0; };
    };
    if (!(_raw isEqualType "")) then { _raw = ""; };
    private _parts = _raw splitString "|";
    private _st = "";
    if ((count _parts) > 0) then { _st = _parts select 0; };
    if (!(_st in ["up", "down", "stopped"])) exitWith { true };
    private _err = "";
    if ((count _parts) > 2) then { _err = _parts select 2; };
    private _was = missionNamespace getVariable ["EEM_wsUp", true];
    private _up = (_st == "up");
    missionNamespace setVariable ["EEM_wsUp", _up];
    missionNamespace setVariable ["EEM_wsErr", _err];
    if (_up) then {
        // First sight of this socket: the server it is on is the one everything uses from now on
        // (fn_serverUrl), until the person picks another. A launch order still being carried out
        // says so itself when it is in (fn_intentApply).
        private _cu = uiNamespace getVariable ["EEM_connUrl", ""];
        if ((!((missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true)) && {_cu isEqualType ""} && {_cu != ""} && {!((uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true)} && {!(([] call EEM_fnc_serverUrl) isEqualTo ([_cu] call EEM_fnc_urlNormal))}) then {
            uiNamespace setVariable ["EEM_intentUrlLive", _cu];
            diag_log text format ["[EEM] transport: on %1, the address in effect from now on", _cu];
        };
        missionNamespace setVariable ["EEM_wsConfirmed", true];
    };
    if (!(_was isEqualTo _up)) then {
        ["transport", _st] call EEM_fnc_diagCount;
        [["info", "warn"] select (_st == "down"), "transport", _st, ["cause", _err]] call EEM_fnc_log;
        // Back up after a loss: the extension replays a session.join, never a session.create, so
        // a host was left outside its own session (2026-12-14: not_joined x8 after 18:21:37).
        // The creator asks to join again, with its resume token (fn_panelJoin, fn_identityAttach).
        if (_up && {(missionNamespace getVariable ["EEM_sessionId", ""]) isNotEqualTo ""} && {(missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo (missionNamespace getVariable ["EEM_sessionId", ""])}) then {
            diag_log text format ["[EEM] transport: up again, the host rejoins its session %1", missionNamespace getVariable ["EEM_sessionId", ""]];
            [missionNamespace getVariable ["EEM_sessionId", ""], "", ""] call EEM_fnc_panelJoin;
        };
    };
    // A server whose name does not resolve (a tunnel that is gone): said once and stopped after a
    // few seconds, not retried in silence (30 times on 2026-12-14). A saved tunnel address that is
    // dead is forgotten, so the next start does not dial it again.
    if ((!_up) && {((toLower _err) find "host name not found") >= 0}) then {
        private _dn = (missionNamespace getVariable ["EEM_wsDnsFails", 0]) + 1;
        missionNamespace setVariable ["EEM_wsDnsFails", _dn];
        if (_dn == 4) then {
            private _u = missionNamespace getVariable ["EEM_menuUrl", ""];
            diag_log text format ["[EEM] transport: %1 does not resolve (4 tries), connection stopped", _u];
            [(["net.deadHost", _u] call EEM_fnc_tr), 2] call EEM_fnc_menuSay;
            if ((((toLower _u) find ".trycloudflare.com") >= 0) && {([profileNamespace getVariable ["EEM_serverUrl", ""]] call EEM_fnc_urlNormal) isEqualTo ([_u] call EEM_fnc_urlNormal)}) then {
                profileNamespace setVariable ["EEM_serverUrl", ""];
                saveProfileNamespace;
                diag_log text format ["[EEM] transport: the saved address %1 was a tunnel that is gone, forgotten", _u];
            };
            if (([uiNamespace getVariable ["EEM_intentUrlLive", ""]] call EEM_fnc_urlNormal) isEqualTo ([_u] call EEM_fnc_urlNormal)) then { uiNamespace setVariable ["EEM_intentUrlLive", ""]; };
            [] call EEM_fnc_menuDisconnect;
        };
    } else {
        missionNamespace setVariable ["EEM_wsDnsFails", 0];
    };
    _up
