    // Autotest cases AT330-AT336: private sessions on the game side (0.7.0). The join code that
    // changes after a kick, who is kept out, Let back in, the refusals (kicked, banned,
    // unknown-session) and the creator / admin tokens on the dock's session list.
    // Nothing reaches the server: sends go through the dry-send window of fn_extCall, and
    // fn_sessionRefused does not close the socket inside it. Every variable touched is saved first
    // and put back at the end, the profile's last-session record and creator tokens included.
    // No token value is ever written to the log: the checks say "present" or "absent".
    private _svDry = missionNamespace getVariable ["EEM_atDrySendAt", -1];
    private _svJ = missionNamespace getVariable ["EEM_joined", false];
    private _svS = missionNamespace getVariable ["EEM_sessionId", ""];
    private _svM = missionNamespace getVariable ["EEM_menuSession", ""];
    private _svL = missionNamespace getVariable ["EEM_listening", false];
    private _svC = missionNamespace getVariable ["EEM_connected", false];
    private _svJc = missionNamespace getVariable ["EEM_joinCode", ""];
    private _svJs = missionNamespace getVariable ["EEM_joinCodeSid", ""];
    private _svJd = missionNamespace getVariable ["EEM_joinedCode", []];
    private _svB = missionNamespace getVariable ["EEM_lobbyBans", []];
    private _svA = missionNamespace getVariable ["EEM_joinAsk", []];
    private _svLob = missionNamespace getVariable ["EEM_dockLobbies", []];
    private _svLast = profileNamespace getVariable ["EEM_lastSession", []];
    private _svUrl = uiNamespace getVariable ["EEM_connUrl", ""];
    private _svTokU = [uiNamespace getVariable "EEM_creatorTokens"];
    private _svTokP = profileNamespace getVariable ["EEM_creatorTokens", []];
    private _sid = "sess_at330";
    private _r = "";
    private _r2 = "";
    private _r3 = "";
    private _ok = false;
    private _sent = "";
    private _rows = [];
    missionNamespace setVariable ["EEM_atDrySendAt", diag_tickTime];
    missionNamespace setVariable ["EEM_sessionId", _sid];
    missionNamespace setVariable ["EEM_joined", true];

    // AT330 - the host's code follows lobby.state: a new code after a kick replaces EEM_joinCode,
    // so the code line, the invite card and Copy invite (fn_dockInvite "code") all give the new one.
    // The same code again changes nothing; another session's lobby.state is ignored.
    missionNamespace setVariable ["EEM_joinCodeSid", _sid];
    missionNamespace setVariable ["EEM_joinCode", "OLD330"];
    _r = [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["code", "NEW330"]]] call EEM_fnc_lobbyCode;
    _r2 = [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["code", "NEW330"]]] call EEM_fnc_lobbyCode;
    _r3 = [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", "sess_other"], ["code", "XXX330"]]] call EEM_fnc_lobbyCode;
    _ok = (_r == "changed") && {_r2 == "same"} && {_r3 == "ignored"} && {(missionNamespace getVariable ["EEM_joinCode", ""]) isEqualTo "NEW330"} && {(["code", _sid] call EEM_fnc_dockInvite) isEqualTo "NEW330"};
    ["AT330.hostCodeFollows", _ok, format ["kick %1, same code %2, other session %3, invite code %4 (want changed, same, ignored, NEW330)", _r, _r2, _r3, ["code", _sid] call EEM_fnc_dockInvite]] call EEM_fnc_atCheck;

    // AT331 - a member's code follows too (EEM_joinedCode), and EEM_joinCodeSid is left alone:
    // the dock reads it as "this PC created the session".
    missionNamespace setVariable ["EEM_joinCodeSid", ""];
    missionNamespace setVariable ["EEM_joinedCode", [_sid, "MEM331"]];
    _r = [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["code", "NEW331"]]] call EEM_fnc_lobbyCode;
    missionNamespace setVariable ["EEM_joinedCode", []];
    _r2 = [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["code", "FIRST331"]]] call EEM_fnc_lobbyCode;
    _ok = (_r == "changed") && {_r2 == "first"} && {(missionNamespace getVariable ["EEM_joinCodeSid", "x"]) isEqualTo ""} && {(["code", _sid] call EEM_fnc_dockInvite) isEqualTo "FIRST331"};
    ["AT331.memberCodeFollows", _ok, format ["member after a kick %1, first code %2, invite code %3 (want changed, first, FIRST331)", _r, _r2, ["code", _sid] call EEM_fnc_dockInvite]] call EEM_fnc_atCheck;

    // AT332 - who is kept out: lobby.state bans are stored, named, their end time is told only when
    // it is an epoch in milliseconds, and an empty list clears them.
    [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["code", "FIRST331"], ["bans", [createHashMapFromArray [["clientId", "c_at332"], ["name", "Kept Out"], ["until", 1765800000000]], "junk"]]]] call EEM_fnc_lobbyCode;
    _rows = missionNamespace getVariable ["EEM_lobbyBans", []];
    _r = [1765800000000] call EEM_fnc_banUntil;
    _ok = ((count _rows) == 1) && {(["c_at332"] call EEM_fnc_banName) isEqualTo "Kept Out"} && {(["c_none"] call EEM_fnc_banName) isEqualTo "c_none"} && {(count _r) == 9} && {(_r find " UTC") == 5} && {([0] call EEM_fnc_banUntil) isEqualTo "?"} && {([1765800000] call EEM_fnc_banUntil) isEqualTo "?"} && {(["x"] call EEM_fnc_banUntil) isEqualTo "?"};
    ["AT332a.bansStored", _ok, format ["%1 kept out (want 1, the junk entry dropped), until %2, until of 0 / seconds / text: %3 %4 %5", count _rows, _r, [0] call EEM_fnc_banUntil, [1765800000] call EEM_fnc_banUntil, ["x"] call EEM_fnc_banUntil]] call EEM_fnc_atCheck;
    [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["code", "FIRST331"]]] call EEM_fnc_lobbyCode;
    ["AT332b.bansCleared", (count (missionNamespace getVariable ["EEM_lobbyBans", [1]])) == 0, format ["%1 kept out after a lobby.state without bans (want 0)", count (missionNamespace getVariable ["EEM_lobbyBans", [1]])]] call EEM_fnc_atCheck;

    // AT333 - Let back in: lobby.unban carries the kept-out person's clientId (not this PC's).
    missionNamespace setVariable ["EEM_lastSent", ""];
    _r = ["c_at333"] call EEM_fnc_memberUnban;
    _sent = missionNamespace getVariable ["EEM_lastSent", ""];
    _r2 = [""] call EEM_fnc_memberUnban;
    _ok = (_r isEqualTo true) && {_r2 isEqualTo false} && {(_sent find """lobby.unban""") >= 0} && {(_sent find """c_at333""") >= 0};
    ["AT333.unbanPayload", _ok, format ["sent %1, empty id refused %2, frame has lobby.unban %3 and the target %4", _r, _r2 isEqualTo false, (_sent find """lobby.unban""") >= 0, (_sent find """c_at333""") >= 0]] call EEM_fnc_atCheck;

    // AT334 - removed by the host: the session is left, the Rejoin record of that session goes
    // (it would only get "banned"), and the socket would be closed so the extension stops
    // replaying the join (inside the autotest that step is recorded, not run).
    profileNamespace setVariable ["EEM_lastSession", ["ws://127.0.0.1:8787", _sid, "AT334", "Stratis"]];
    missionNamespace setVariable ["EEM_atRefusedDry", ""];
    missionNamespace setVariable ["EEM_joined", true];
    missionNamespace setVariable ["EEM_sessionId", _sid];
    _r = ["kicked", createHashMapFromArray [["kind", "kicked"], ["sessionId", _sid], ["reason", "kicked"]]] call EEM_fnc_sessionRefused;
    _ok = (_r isEqualTo true) && {(missionNamespace getVariable ["EEM_joined", true]) isEqualTo false} && {(missionNamespace getVariable ["EEM_sessionId", "x"]) isEqualTo ""} && {(profileNamespace getVariable ["EEM_lastSession", [1]]) isEqualTo []} && {(missionNamespace getVariable ["EEM_atRefusedDry", ""]) isEqualTo "kicked"};
    ["AT334a.kickedLeaves", _ok, format ["handled %1, joined %2, session ""%3"", rejoin record %4, close step %5", _r, missionNamespace getVariable ["EEM_joined", true], missionNamespace getVariable ["EEM_sessionId", "x"], profileNamespace getVariable ["EEM_lastSession", [1]], missionNamespace getVariable ["EEM_atRefusedDry", ""]]] call EEM_fnc_atCheck;
    // banned on a join: same, no retry; the message says the time left in hours, from leftMs.
    profileNamespace setVariable ["EEM_lastSession", ["ws://127.0.0.1:8787", _sid, "AT334", "Stratis"]];
    missionNamespace setVariable ["EEM_atRefusedDry", ""];
    missionNamespace setVariable ["EEM_joinAsk", [_sid, diag_tickTime]];
    _r = ["banned", createHashMapFromArray [["kind", "error"], ["code", "banned"], ["detail", "kept out for 23 h 59 min"], ["leftMs", 86340000]]] call EEM_fnc_sessionRefused;
    private _saidH = (missionNamespace getVariable ["EEM_atRefusedText", ""]) isEqualTo (["msg.bannedLeft", ["msg.left.h", 24] call EEM_fnc_tr] call EEM_fnc_tr);
    _ok = (_r isEqualTo true) && {(profileNamespace getVariable ["EEM_lastSession", [1]]) isEqualTo []} && {(missionNamespace getVariable ["EEM_atRefusedDry", ""]) isEqualTo "banned"} && {(missionNamespace getVariable ["EEM_joinAsk", [1]]) isEqualTo []} && {_saidH};
    ["AT334b.bannedOnJoin", _ok, format ["hours said %1, handled %2, rejoin record %3, close step %4, join marker %5", _saidH, _r, profileNamespace getVariable ["EEM_lastSession", [1]], missionNamespace getVariable ["EEM_atRefusedDry", ""], missionNamespace getVariable ["EEM_joinAsk", [1]]]] call EEM_fnc_atCheck;

    // AT335 - unknown-session: a join answer only while a join is pending (a stranger asking for
    // a private id gets it, as for an id that does not exist). Then the Rejoin record of that id
    // goes; outside a join (a dock query) it is ignored.
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_joinAsk", []];
    profileNamespace setVariable ["EEM_lastSession", ["ws://127.0.0.1:8787", _sid, "AT335", "Stratis"]];
    _r = ["unknown-session", createHashMapFromArray [["kind", "error"], ["code", "unknown-session"]]] call EEM_fnc_sessionRefused;
    _r2 = profileNamespace getVariable ["EEM_lastSession", []];
    missionNamespace setVariable ["EEM_joinAsk", [_sid, diag_tickTime]];
    _r3 = ["unknown-session", createHashMapFromArray [["kind", "error"], ["code", "unknown-session"]]] call EEM_fnc_sessionRefused;
    _ok = (_r isEqualTo false) && {(count _r2) == 4} && {_r3 isEqualTo true} && {(profileNamespace getVariable ["EEM_lastSession", [1]]) isEqualTo []} && {(missionNamespace getVariable ["EEM_listening", false]) isEqualTo true};
    ["AT335.unknownSession", _ok, format ["outside a join %1 (record kept %2), on a join %3 (record now %4)", _r, (count _r2) == 4, _r3, profileNamespace getVariable ["EEM_lastSession", [1]]]] call EEM_fnc_atCheck;

    // AT336 - the session list: the creator token from session.created goes with ui.query
    // "sessions" on the server it came from; "@local" (the extension puts this PC's server admin
    // token in) only on a loopback address. A private row is marked.
    uiNamespace setVariable ["EEM_creatorTokens", []];
    uiNamespace setVariable ["EEM_connUrl", "ws://127.0.0.1:8787"];
    _r = ["set", _sid, "short"] call EEM_fnc_creatorToken;
    _r2 = ["set", _sid, "at336abcdef0123456789abcdef012345"] call EEM_fnc_creatorToken;
    missionNamespace setVariable ["EEM_connected", true];
    missionNamespace setVariable ["EEM_lastSent", ""];
    ["sessions"] call EEM_fnc_dockQuery;
    _sent = missionNamespace getVariable ["EEM_lastSent", ""];
    _ok = (_r isEqualTo false) && {_r2 isEqualTo true} && {(_sent find """creatorToken""") >= 0} && {(_sent find "at336abcdef") >= 0} && {(_sent find """adminToken"":""@local""") >= 0};
    ["AT336a.tokensOnLocal", _ok, format ["bad token refused %1, kept %2, creator token in the query %3, admin placeholder %4", _r isEqualTo false, _r2, (_sent find """creatorToken""") >= 0, (_sent find """@local""") >= 0]] call EEM_fnc_atCheck;
    uiNamespace setVariable ["EEM_connUrl", "wss://eem.example.org/ws"];
    missionNamespace setVariable ["EEM_lastSent", ""];
    ["sessions"] call EEM_fnc_dockQuery;
    _sent = missionNamespace getVariable ["EEM_lastSent", ""];
    ["AT336b.noTokensElsewhere", ((_sent find "creatorToken") < 0) && {(_sent find "adminToken") < 0} && {(_sent find "ui.query") >= 0}, format ["another server: creator token %1, admin placeholder %2 (want both absent)", (_sent find "creatorToken") >= 0, (_sent find "adminToken") >= 0]] call EEM_fnc_atCheck;
    [createHashMapFromArray [["kind", "ui.result"], ["reqId", 4242], ["ok", true], ["data", createHashMapFromArray [["lobbies", [createHashMapFromArray [["sessionId", _sid], ["title", "Mine"], ["hostName", "Me"], ["players", 1], ["maxPlayers", 8], ["world", "Stratis"], ["visibility", "private"]], createHashMapFromArray [["sessionId", "sess_pub"], ["title", "Open"], ["hostName", "Them"], ["players", 2], ["maxPlayers", 8], ["world", "Altis"], ["visibility", "public"]]]]]]]] call EEM_fnc_dockTap;
    _rows = missionNamespace getVariable ["EEM_dockLobbies", []];
    _ok = ((count _rows) == 2) && {(((_rows select 0) select 0) find (["dock.sess.private"] call EEM_fnc_tr)) >= 0} && {(((_rows select 1) select 0) find (["dock.sess.private"] call EEM_fnc_tr)) < 0};
    ["AT336c.privateMarked", _ok, format ["%1 rows; private row ""%2""", count _rows, [(_rows select 0) select 0, "?"] select ((count _rows) == 0)]] call EEM_fnc_atCheck;

    // Restore.
    missionNamespace setVariable ["EEM_joined", _svJ];
    missionNamespace setVariable ["EEM_sessionId", _svS];
    missionNamespace setVariable ["EEM_menuSession", _svM];
    missionNamespace setVariable ["EEM_listening", _svL];
    missionNamespace setVariable ["EEM_connected", _svC];
    missionNamespace setVariable ["EEM_joinCode", _svJc];
    missionNamespace setVariable ["EEM_joinCodeSid", _svJs];
    missionNamespace setVariable ["EEM_joinedCode", _svJd];
    missionNamespace setVariable ["EEM_lobbyBans", _svB];
    missionNamespace setVariable ["EEM_joinAsk", _svA];
    missionNamespace setVariable ["EEM_dockLobbies", _svLob];
    missionNamespace setVariable ["EEM_atRefusedDry", nil];
    missionNamespace setVariable ["EEM_atDrySendAt", _svDry];
    profileNamespace setVariable ["EEM_lastSession", _svLast];
    profileNamespace setVariable ["EEM_creatorTokens", _svTokP];
    uiNamespace setVariable ["EEM_creatorTokens", _svTokU select 0];
    uiNamespace setVariable ["EEM_connUrl", _svUrl];
    saveProfileNamespace;
    true
