    // The identity secret a 0.7.0 server hands out (identity.state `idToken`, docs/dev/protocol.md
    // "identity"). To the server the secret IS the person: whoever presents it is them, whatever
    // client id the game runs under today, so the same player stays the same person across restarts.
    //   ["attach", msg] call EEM_fnc_idSecret     ->  true when idToken was put on a session.join /
    //                                                  session.create (the secret, or "" to ask for one)
    //   ["features", list] call EEM_fnc_idSecret  ->  true when the server at this address announces
    //                                                  "identity" (remembered), false when it does not
    //                                                  (forgotten: nothing is ever sent to it)
    //   ["store", msg] call EEM_fnc_idSecret      ->  true when an identity.state was kept
    //   ["get"] call EEM_fnc_idSecret             ->  the secret for this address, "" when none
    // Kept in the profile (a restart, and a preview, which replaces missionNamespace: AGENTS.md 4.26)
    // as [address, secret], ONE per server address, 16 addresses at most, the one used longest ago
    // dropped. Rows of the first 0.7.0 build were [address, clientId, secret]: read as [address,
    // secret], and written back that way at the next change. The secret goes to the address it came
    // from and nowhere else. Never logged, never in a report (fn_diagState lists it to mask).
    // The first join to an address never seen asks (idToken ""), so a player is protected from their
    // first visit: it once waited for the features in the answer, and until the next join anybody
    // could pass for them. A server too old to know the field ignores it, and its features then have
    // the address forgotten: later joins there carry nothing.
    params [["_mode", "get", [""]], ["_arg", 0]];
    private _url = uiNamespace getVariable ["EEM_connUrl", ""];
    if (!(_url isEqualType "")) then { _url = ""; };
    _url = toLower _url;
    private _list = profileNamespace getVariable ["EEM_idSecrets", []];
    if (!(_list isEqualType [])) then { _list = []; };
    _list = _list select { (_x isEqualType []) && {(count _x) in [2, 3]} && {({_x isEqualType ""} count _x) == (count _x)} };
    _list = _list apply { [_x select 0, _x select ((count _x) - 1)] };
    private _at = _list findIf { (_x select 0) isEqualTo _url };
    private _save = {
        // Over 16, the oldest address that never gave a secret goes first (each address tried leaves
        // a row), else the oldest of all; never the row just written, which is the last.
        for "_i" from 17 to (count _list) do {
            private _drop = _list findIf { (_x select 1) == "" };
            if ((_drop < 0) || {_drop == ((count _list) - 1)}) then { _drop = 0; };
            _list deleteAt _drop;
        };
        profileNamespace setVariable ["EEM_idSecrets", _list];
        saveProfileNamespace;
    };

    if (_mode == "attach") exitWith {
        if (!(_arg isEqualType createHashMap)) exitWith { false };
        if (!((_arg getOrDefault ["kind", ""]) in ["session.join", "session.create"])) exitWith { false };
        if (_url == "") exitWith { false };
        // The one server not asked: this address answered already, without "identity". An invite
        // (fn_joinMsg) asks even there: without an idToken it would be refused and stay unspent.
        private _here = (uiNamespace getVariable ["EEM_connUrl", ""]) isEqualTo (missionNamespace getVariable ["EEM_serverFeaturesUrl", ""]);
        if ((_at < 0) && {_here} && {!("invite" in _arg)} && {!(["identity"] call EEM_fnc_srvFeature)}) exitWith { false };
        // The address is remembered from here on, so the secret the answer brings is kept ("store").
        if (_at < 0) then {
            _list pushBack [_url, ""];
            call _save;
            _at = (count _list) - 1;
            ["info", "identity", "asked", ["server", _url, "invite", "invite" in _arg]] call EEM_fnc_log;
        };
        _arg set ["idToken", (_list select _at) select 1];
        true
    };

    if (_mode == "features") exitWith {
        if (_url == "") exitWith { false };
        private _fts = [];
        if (_arg isEqualType []) then { _fts = _arg; };
        if (!("identity" in _fts)) exitWith {
            if (_at >= 0) then {
                _list deleteAt _at;
                call _save;
                ["info", "identity", "forgotten", ["server", _url, "why", "the server no longer announces identity"]] call EEM_fnc_log;
            };
            false
        };
        if (_at < 0) then {
            // Known from now on, so the next join here asks for a secret.
            _list pushBack [_url, ""];
            call _save;
            ["info", "identity", "server announces it", ["server", _url, "then", "the next join asks for a secret"]] call EEM_fnc_log;
        };
        true
    };

    if (_mode == "store") exitWith {
        if (!(_arg isEqualType createHashMap)) exitWith { false };
        private _sid = _arg getOrDefault ["sessionId", ""];
        private _for = _arg getOrDefault ["clientId", ""];
        private _tok = _arg getOrDefault ["idToken", ""];
        if ((!(_tok isEqualType "")) || {!(_for isEqualType "")} || {!(_sid isEqualType "")}) exitWith {
            ["warn", "identity", "refused", ["why", "fields of the wrong type"]] call EEM_fnc_log;
            false
        };
        // The server's shape exactly: eemid_ and 64 lowercase hex digits. Anything else is not kept.
        private _hex = toArray (_tok select [6]);
        private _shape = ((count _tok) == 70) && {(_tok select [0, 6]) isEqualTo "eemid_"} && {(_hex findIf { !(((_x >= 48) && {_x <= 57}) || {(_x >= 97) && {_x <= 102}}) }) < 0};
        if (!_shape) exitWith { ["warn", "identity", "refused", ["why", "not a secret of the expected shape"]] call EEM_fnc_log; false };
        // The answer to THIS game's join: it names the client id this game joined with and the
        // session it is in. The id only checks the frame is ours; the secret is kept per address.
        private _cid = missionNamespace getVariable ["EEM_clientId", ""];
        if ((!(_cid isEqualType "")) || {_cid == ""} || {!(_for isEqualTo _cid)}) exitWith { ["warn", "identity", "refused", ["why", "for another clientId"]] call EEM_fnc_log; false };
        // identity.state comes BEFORE session.state: on a first join (by code, or with an invite)
        // this game does not know its session yet. The join it is waiting for (fn_joinMsg sets
        // EEM_joinAsk, 30 s) stands in for it: same session id, or any when it asked by code.
        private _ja = missionNamespace getVariable ["EEM_joinAsk", []];
        private _waiting = (_ja isEqualType []) && {(count _ja) >= 2} && {(_ja select 1) isEqualType 0} && {(diag_tickTime - (_ja select 1)) < 30} && {((_ja select 0) isEqualTo "") || {(_ja select 0) isEqualTo _sid}};
        if ((!(_sid isEqualTo (call EEM_fnc_actSid))) && {!_waiting}) exitWith { ["warn", "identity", "refused", ["why", "for another session", "sid", _sid]] call EEM_fnc_log; false };
        // Only a server this game asked ("attach" remembers the address when it asks).
        if (_at < 0) exitWith { ["warn", "identity", "refused", ["why", "this game did not ask this server"]] call EEM_fnc_log; false };
        // A new secret replaces the old one: the server makes a new person only when the one this
        // game held matched nobody (a server whose records were reset), so the old one is dead.
        private _had = ((_list select _at) select 1) != "";
        _list deleteAt _at;
        _list pushBack [_url, _tok];
        call _save;
        ["info", "identity", "secret kept", ["server", _url, "servers", count _list, "replaced", _had]] call EEM_fnc_log;
        true
    };

    if (_at < 0) exitWith { "" };
    (_list select _at) select 1
