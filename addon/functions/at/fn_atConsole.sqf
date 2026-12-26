    // Autotest cases AT385-AT394: the 0.7.0 console pass, the identity secret, the members' marks and
    // the session's name, on the game side.
    //   AT385 a console pass is asked only by the host or an admin, only of a server that offers it
    //   AT386 the pass link is built only from the server's own address, refused otherwise
    //   AT387 neither the pass nor the identity secret reaches a log line or the problem report
    //   AT388 one identity secret per server address, sent back there whatever the clientId; old rows migrated
    //   AT389 nothing is sent to a server that does not announce identity
    //   AT390 at most 16 server addresses are kept, the oldest dropped
    //   AT391 the members' marks from a lobby.state fixture, hostile strings included, note only when sent
    //   AT392 the host renames the session; the new name follows a lobby.state
    //   AT393 everything touched is back as it was
    //   AT394 the very first join to a server asks for a secret, and keeps the one that answers it
    // Called from fn_atCoverage. Unscheduled (isNil): the frame pump must not hand a real frame to the
    // same functions halfway through a case. Nothing reaches the server (dry-send window of fn_extCall),
    // nothing is opened or copied (the pass answers go to the "test" action), and no secret is written
    // to the log: the checks say "present" or "absent".
    isNil {
        private _sv = [
            missionNamespace getVariable ["EEM_atDrySendAt", -1], missionNamespace getVariable ["EEM_sessionId", ""],
            missionNamespace getVariable ["EEM_connected", false], missionNamespace getVariable ["EEM_clientId", ""],
            missionNamespace getVariable ["EEM_myRole", ""], missionNamespace getVariable ["EEM_joinCodeSid", ""],
            [missionNamespace getVariable "EEM_serverFeatures"], [missionNamespace getVariable "EEM_serverFeaturesUrl"],
            uiNamespace getVariable ["EEM_connUrl", ""], +(profileNamespace getVariable ["EEM_idSecrets", []]),
            [uiNamespace getVariable "EEM_people"], [uiNamespace getVariable "EEM_cpassPending"],
            [uiNamespace getVariable "EEM_cpassAt"], missionNamespace getVariable ["EEM_sessionTitle", ""],
            +(profileNamespace getVariable ["EEM_lastSession", []]), [uiNamespace getVariable "EEM_logTap"],
            missionNamespace getVariable ["EEM_lastSent", ""], [missionNamespace getVariable "EEM_presenceCache"],
            +(missionNamespace getVariable ["EEM_joinAsk", []]), missionNamespace getVariable ["EEM_shareUrl", ""]
        ];
        private _sid = "sess_at385";
        private _url = "ws://at385.test:8090";
        private _hex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        private _tok = "eemp_" + _hex;
        private _idh = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
        private _idt = "eemid_" + _idh;
        private _r = false;
        private _s = "";
        private _m = createHashMap;
        private _j = createHashMap;
        private _ok = false;
        missionNamespace setVariable ["EEM_atDrySendAt", diag_tickTime];
        missionNamespace setVariable ["EEM_sessionId", _sid];
        missionNamespace setVariable ["EEM_connected", true];
        missionNamespace setVariable ["EEM_clientId", "ent_at385aaaaaaaaaaaa"];
        missionNamespace setVariable ["EEM_joinCodeSid", ""];
        missionNamespace setVariable ["EEM_presenceCache", []];
        uiNamespace setVariable ["EEM_connUrl", _url];
        missionNamespace setVariable ["EEM_serverFeatures", ["consolePass", "identity"]];
        missionNamespace setVariable ["EEM_serverFeaturesUrl", _url];

        // AT385 - the pass request. An editor is refused here and sends nothing; an admin sends one
        // console.pass for this session, with a reqId and nothing secret; a server that does not
        // announce consolePass gets nothing, even from the host.
        missionNamespace setVariable ["EEM_myRole", "editor"];
        missionNamespace setVariable ["EEM_lastSent", ""];
        uiNamespace setVariable ["EEM_cpassAt", -100];
        private _a1 = ["ask", "test"] call EEM_fnc_consolePass;
        private _s1 = missionNamespace getVariable ["EEM_lastSent", ""];
        private _c1 = ["can"] call EEM_fnc_consolePass;
        missionNamespace setVariable ["EEM_myRole", "admin"];
        private _c2 = ["can"] call EEM_fnc_consolePass;
        private _a2 = ["ask", "test"] call EEM_fnc_consolePass;
        _s = missionNamespace getVariable ["EEM_lastSent", ""];
        _j = [_s] call EEM_fnc_jsonParse;
        if (isNil "_j") then { _j = createHashMap; };
        private _p2 = uiNamespace getVariable ["EEM_cpassPending", []];
        private _f2 = (_j isEqualType createHashMap) && {(_j getOrDefault ["kind", ""]) isEqualTo "console.pass"} && {(_j getOrDefault ["sessionId", ""]) isEqualTo _sid} && {((_j getOrDefault ["reqId", ""]) select [0, 5]) isEqualTo "cpass"} && {!("revoke" in _j)};
        missionNamespace setVariable ["EEM_serverFeatures", ["identity"]];
        missionNamespace setVariable ["EEM_joinCodeSid", _sid];
        missionNamespace setVariable ["EEM_lastSent", ""];
        uiNamespace setVariable ["EEM_cpassAt", -100];
        private _a3 = ["ask", "test"] call EEM_fnc_consolePass;
        private _s3 = missionNamespace getVariable ["EEM_lastSent", ""];
        missionNamespace setVariable ["EEM_serverFeatures", ["consolePass", "identity"]];
        missionNamespace setVariable ["EEM_joinCodeSid", ""];
        ["AT385.passHostOnly", (_a1 isEqualTo false) && {_s1 == ""} && {_c1 isEqualTo false} && {_c2 isEqualTo true} && {_a2 isEqualTo true} && {_f2} && {(count _p2) == 4} && {(_p2 select 1) isEqualTo "test"} && {_a3 isEqualTo false} && {_s3 == ""},
            format ["editor asked=%1 sent=%2 can=%3 | admin can=%4 asked=%5 frame ok=%6 pending=%7 | no feature asked=%8 sent=%9", _a1, _s1 != "", _c1, _c2, _a2, _f2, count _p2, _a3, _s3 != ""]] call EEM_fnc_atCheck;

        // AT386 - the link: http for ws, https for wss, the server's host and port and nothing else.
        private _good = [
            ["ws://at386.test:8090", "http://at386.test:8090/admin/#pass=" + _tok],
            ["wss://abc-def.trycloudflare.com", "https://abc-def.trycloudflare.com/admin/#pass=" + _tok],
            ["WS://192.168.1.20:8090/ws", "http://192.168.1.20:8090/admin/#pass=" + _tok]
        ];
        private _gOk = ({ (["link", _x select 0, "/admin/#pass=" + _tok] call EEM_fnc_consolePass) isEqualTo (_x select 1) } count _good) == (count _good);
        private _bad = [
            ["http://at386.test:8090", "/admin/#pass=" + _tok], ["file://C:/x", "/admin/#pass=" + _tok],
            ["ws://user:pw@at386.test:8090", "/admin/#pass=" + _tok], ["ws://at 386.test:8090", "/admin/#pass=" + _tok],
            ["ws://at386.test:99999", "/admin/#pass=" + _tok], ["ws://at386.test:", "/admin/#pass=" + _tok],
            ["ws://[::1]:8090", "/admin/#pass=" + _tok], ["ws://at386.test:8090", "/admin/#pass=eemp_short"],
            ["ws://at386.test:8090", "/evil/#pass=" + _tok], ["ws://at386.test:8090", "/admin/#pass=" + _tok + "&x=1"],
            ["ws://at386.test:8090", "/admin/#pass=" + (toUpper _tok)], ["ws://at386.test:8090?x", "/admin/#pass=" + _tok]
        ];
        private _bOk = ({ (["link", _x select 0, _x select 1] call EEM_fnc_consolePass) isEqualTo "" } count _bad) == (count _bad);
        // The answer: only to this game's own request, for this session, with a path that is exactly
        // /admin/#pass=<token>; the link then comes from the address this game connected to.
        uiNamespace setVariable ["EEM_cpassPending", []];
        private _r1 = ["answer", createHashMapFromArray [["kind", "console.pass.state"], ["ok", true], ["reqId", "cpass1"], ["sessionId", _sid], ["token", _tok], ["path", "/admin/#pass=" + _tok]]] call EEM_fnc_consolePass;
        uiNamespace setVariable ["EEM_cpassPending", ["cpass9", "test", _sid, diag_tickTime]];
        private _r2 = ["answer", createHashMapFromArray [["kind", "console.pass.state"], ["ok", true], ["reqId", "cpass9"], ["sessionId", _sid], ["token", _tok], ["path", "http://evil.example/#pass=" + _tok]]] call EEM_fnc_consolePass;
        uiNamespace setVariable ["EEM_cpassPending", ["cpass9", "test", _sid, diag_tickTime]];
        private _r3 = ["answer", createHashMapFromArray [["kind", "console.pass.state"], ["ok", true], ["reqId", "cpass9"], ["sessionId", "sess_other"], ["token", _tok], ["path", "/admin/#pass=" + _tok]]] call EEM_fnc_consolePass;
        uiNamespace setVariable ["EEM_cpassPending", ["cpass9", "test", _sid, diag_tickTime]];
        private _r4 = ["answer", createHashMapFromArray [["kind", "console.pass.state"], ["ok", true], ["reqId", "cpass9"], ["sessionId", _sid], ["token", _tok], ["path", "/admin/#pass=" + _tok]]] call EEM_fnc_consolePass;
        private _p4 = uiNamespace getVariable ["EEM_cpassPending", [1]];
        // A server on this PC: the link takes the share address (a friend cannot open 127.0.0.1), and
        // falls back to the connection's own address when the share address is not one it can use.
        uiNamespace setVariable ["EEM_connUrl", "ws://127.0.0.1:8090"];
        missionNamespace setVariable ["EEM_shareUrl", "wss://at386-share.test"];
        uiNamespace setVariable ["EEM_cpassPending", ["cpass7", "test", _sid, diag_tickTime]];
        private _r5 = ["answer", createHashMapFromArray [["kind", "console.pass.state"], ["ok", true], ["reqId", "cpass7"], ["sessionId", _sid], ["token", _tok], ["path", "/admin/#pass=" + _tok]]] call EEM_fnc_consolePass;
        missionNamespace setVariable ["EEM_shareUrl", "my place, port 8090"];
        uiNamespace setVariable ["EEM_cpassPending", ["cpass6", "test", _sid, diag_tickTime]];
        private _r6 = ["answer", createHashMapFromArray [["kind", "console.pass.state"], ["ok", true], ["reqId", "cpass6"], ["sessionId", _sid], ["token", _tok], ["path", "/admin/#pass=" + _tok]]] call EEM_fnc_consolePass;
        missionNamespace setVariable ["EEM_shareUrl", _sv select 19];
        uiNamespace setVariable ["EEM_connUrl", _url];
        private _loopOk = (_r5 isEqualTo ("https://at386-share.test/admin/#pass=" + _tok)) && {_r6 isEqualTo ("http://127.0.0.1:8090/admin/#pass=" + _tok)};
        ["AT386.passLinkOwnHost", _gOk && {_bOk} && {_r1 isEqualTo "ignored"} && {_r2 isEqualTo "refused"} && {_r3 isEqualTo "refused"} && {_r4 isEqualTo ("http://at385.test:8090/admin/#pass=" + _tok)} && {(count _p4) == 0} && {_loopOk},
            format ["good=%1 bad refused=%2 unasked=%3 badPath=%4 otherSession=%5 fromConnection=%6 pendingCleared=%7 loopback share/fallback=%8", _gOk, _bOk, _r1, _r2, _r3, ["wrong", "right"] select (_r4 isEqualTo ("http://at385.test:8090/admin/#pass=" + _tok)), (count _p4) == 0, _loopOk]] call EEM_fnc_atCheck;

        // AT387 - no secret in a log line or the report. The lines that reached the RPT are read back
        // from fn_log's tap; the report's parts from fn_diagState; the extension's report scrub, if loaded.
        // An empty list first, so "features" below always writes its line (3 lines read at least).
        profileNamespace setVariable ["EEM_idSecrets", []];
        uiNamespace setVariable ["EEM_logTap", []];
        uiNamespace setVariable ["EEM_cpassPending", ["cpass8", "test", _sid, diag_tickTime]];
        // Both answers as the extension hands them over: one poll payload, through fn_onNetFrame.
        ["features", ["identity"]] call EEM_fnc_idSecret;
        [format ['[{"v":1,"kind":"console.pass.state","ok":true,"reqId":"cpass8","sessionId":"%1","token":"%2","path":"/admin/#pass=%2"},{"v":1,"kind":"identity.state","sessionId":"%1","clientId":"ent_at385aaaaaaaaaaaa","idToken":"%3"}]', _sid, _tok, _idt]] call EEM_fnc_onNetFrame;
        private _viaNet = ((uiNamespace getVariable ["EEM_cpassPending", [1]]) isEqualTo []) && {(["get"] call EEM_fnc_idSecret) isEqualTo _idt};
        private _kept = missionNamespace getVariable ["EEM_lastFrame", ""];
        private _keptOk = (_kept isEqualType "") && {(_kept find (_hex select [0, 24])) < 0} && {(_kept find (_idh select [0, 24])) < 0};
        ["warn", "attest", "secret probe", ["idToken", _idt, "link", "http://h:1/admin/#pass=" + _tok, "detail", "x " + _tok, "other", _idt]] call EEM_fnc_log;
        private _tap = uiNamespace getVariable ["EEM_logTap", []];
        uiNamespace setVariable ["EEM_logTap", nil];
        private _ring = ((uiNamespace getVariable ["EEM_errRing", createHashMap]) getOrDefault ["attest/secret probe", []]) param [6, ""];
        private _inLog = ({ ((_x find (_hex select [0, 24])) >= 0) || {(_x find (_idh select [0, 24])) >= 0} } count _tap) + ([0, 1] select (((_ring find (_hex select [0, 24])) >= 0) || {(_ring find (_idh select [0, 24])) >= 0}));
        private _parts = ((["parts"] call EEM_fnc_diagState) apply { _x select 1 }) joinString " ";
        private _inRep = ((_parts find (_hex select [0, 24])) >= 0) || {(_parts find (_idh select [0, 24])) >= 0};
        private _masked = ((["secrets"] call EEM_fnc_diagState) find _idt) >= 0;
        private _ext = "EEM" callExtension ["report.redact", ["pass " + _tok + " id " + _idt]];
        private _e1 = "";
        if ((_ext isEqualType []) && {(count _ext) > 0}) then { _e1 = _ext select 0; };
        private _extOk = (_e1 == "") || {((_e1 find (_hex select [0, 24])) < 0) && {(_e1 find (_idh select [0, 24])) < 0}};
        ["AT387.noSecretInLogOrReport", _viaNet && {_keptOk} && {_inLog == 0} && {(count _tap) >= 3} && {!_inRep} && {_masked} && {_extOk},
            format ["both answers handled from a poll payload=%1 payload kept=%2 lines read=%3 with a secret=%4 report parts=%5 identity secret in the mask list=%6 extension scrub=%7", _viaNet, ["clean", "LEAK"] select (!_keptOk), count _tap, _inLog, ["clean", "LEAK"] select _inRep, _masked, ["clean", "LEAK", "not loaded"] select ([[1, 0] select _extOk, 2] select (_e1 == ""))]] call EEM_fnc_atCheck;

        // AT388 - one secret per server address, sent back on every join and create there whatever
        // the client id the game runs under (the server finds the person by the secret, so a
        // restart keeps them); another address is asked and never sent this one's secret; a frame for another
        // client id or of the wrong shape is not kept; a new secret replaces the old one; and a row
        // of the first 0.7.0 build, [address, clientId, secret], still gives its secret.
        profileNamespace setVariable ["EEM_idSecrets", []];
        _r = ["features", ["identity", "mfile"]] call EEM_fnc_idSecret;
        _m = createHashMapFromArray [["kind", "session.join"]];
        ["attach", _m] call EEM_fnc_idSecret;
        private _ask = _m getOrDefault ["idToken", "absent"];
        private _st1 = ["store", createHashMapFromArray [["kind", "identity.state"], ["sessionId", _sid], ["clientId", "ent_at385aaaaaaaaaaaa"], ["idToken", _idt]]] call EEM_fnc_idSecret;
        private _st2 = ["store", createHashMapFromArray [["kind", "identity.state"], ["sessionId", _sid], ["clientId", "ent_someoneelse0000"], ["idToken", "eemid_" + _hex]]] call EEM_fnc_idSecret;
        private _st3 = ["store", createHashMapFromArray [["kind", "identity.state"], ["sessionId", _sid], ["clientId", "ent_at385aaaaaaaaaaaa"], ["idToken", "eemid_<t color='#ff0000'>x</t>"]]] call EEM_fnc_idSecret;
        _m = createHashMapFromArray [["kind", "session.join"]];
        ["attach", _m] call EEM_fnc_idSecret;
        private _back = (_m getOrDefault ["idToken", ""]) isEqualTo _idt;
        // A restart: another client id, the same secret on a create as on a join.
        missionNamespace setVariable ["EEM_clientId", "ent_at385bbbbbbbbbbbb"];
        _m = createHashMapFromArray [["kind", "session.create"]];
        ["attach", _m] call EEM_fnc_idSecret;
        private _other = (_m getOrDefault ["idToken", ""]) isEqualTo _idt;
        // That game's own identity.state (a server whose records were reset) replaces the secret.
        private _st4 = ["store", createHashMapFromArray [["kind", "identity.state"], ["sessionId", _sid], ["clientId", "ent_at385bbbbbbbbbbbb"], ["idToken", "eemid_" + _hex]]] call EEM_fnc_idSecret;
        private _repl = (["get"] call EEM_fnc_idSecret) isEqualTo ("eemid_" + _hex);
        missionNamespace setVariable ["EEM_clientId", "ent_at385aaaaaaaaaaaa"];
        uiNamespace setVariable ["EEM_connUrl", "ws://at388b.test:8090"];
        _m = createHashMapFromArray [["kind", "session.join"]];
        ["attach", _m] call EEM_fnc_idSecret;
        private _else = _m getOrDefault ["idToken", "absent"];
        // The old row shape, at an address of its own: read, sent, and rewritten as [address, secret]
        // at the next change.
        uiNamespace setVariable ["EEM_connUrl", "ws://at388c.test:8090"];
        profileNamespace setVariable ["EEM_idSecrets", [["ws://at388c.test:8090", "ent_oldclient000000", _idt], ["ws://at388d.test:8090", "", ""]]];
        _m = createHashMapFromArray [["kind", "session.join"]];
        ["attach", _m] call EEM_fnc_idSecret;
        private _old = (_m getOrDefault ["idToken", ""]) isEqualTo _idt;
        uiNamespace setVariable ["EEM_connUrl", "ws://at388e.test:8090"];
        ["features", ["identity"]] call EEM_fnc_idSecret;
        private _rows = profileNamespace getVariable ["EEM_idSecrets", []];
        private _mig = (_rows isEqualTo [["ws://at388c.test:8090", _idt], ["ws://at388d.test:8090", ""], ["ws://at388e.test:8090", ""]]);
        uiNamespace setVariable ["EEM_connUrl", _url];
        ["AT388.idPerServer", _r && {_ask isEqualTo ""} && {_st1} && {!_st2} && {!_st3} && {_back} && {_other} && {_st4} && {_repl} && {_else isEqualTo ""} && {_old} && {_mig},
            format ["announced=%1 first join asks=%2 kept=%3 otherClient kept=%4 hostile kept=%5 sent back=%6 after restart=%7 replaced=%8/%9 otherServer gets no secret=%10 old row sent=%11 migrated=%12", _r, _ask isEqualTo "", _st1, _st2, _st3, _back, _other, _st4, _repl, _else isEqualTo "", _old, _mig]] call EEM_fnc_atCheck;

        // AT389 - a server without the feature: the address is forgotten and no join frame carries
        // idToken, through the real builders (fn_joinMsg + fn_identityAttach) too.
        missionNamespace setVariable ["EEM_serverFeatures", ["mfile", "projects"]];
        _r = ["features", ["mfile", "projects"]] call EEM_fnc_idSecret;
        private _left = ({ (_x select 0) isEqualTo _url } count (profileNamespace getVariable ["EEM_idSecrets", []]));
        _m = ["sess_at389", "", "", 0] call EEM_fnc_joinMsg;
        // An empty session id: with another one, identityAttach would clear the extension's resume
        // token of the real session. The idToken decision does not depend on it.
        [_m, ""] call EEM_fnc_identityAttach;
        _j = createHashMapFromArray [["kind", "session.create"], ["clientId", "x"]];
        [_j, ""] call EEM_fnc_identityAttach;
        ["AT389.noFeatureNothingSent", (!_r) && {_left == 0} && {!("idToken" in _m)} && {!("idToken" in _j)} && {(_m getOrDefault ["kind", ""]) isEqualTo "session.join"},
            format ["announced=%1 kept for this server=%2 join carries idToken=%3 create carries idToken=%4", _r, _left, "idToken" in _m, "idToken" in _j]] call EEM_fnc_atCheck;
        missionNamespace setVariable ["EEM_serverFeatures", ["consolePass", "identity"]];

        // AT390 - 20 servers announce identity in turn: 16 are kept, the first four are gone.
        profileNamespace setVariable ["EEM_idSecrets", []];
        for "_i" from 1 to 20 do {
            uiNamespace setVariable ["EEM_connUrl", format ["ws://at390-%1.test:8090", _i]];
            ["features", ["identity"]] call EEM_fnc_idSecret;
        };
        uiNamespace setVariable ["EEM_connUrl", _url];
        private _kept = (profileNamespace getVariable ["EEM_idSecrets", []]) apply { _x select 0 };
        // The oldest row holds a real secret, the others were only tried: one more address drops a tried one.
        private _full = +(profileNamespace getVariable ["EEM_idSecrets", []]);
        _full set [0, ["ws://at390-keep.test:8090", _idt]];
        profileNamespace setVariable ["EEM_idSecrets", _full];
        uiNamespace setVariable ["EEM_connUrl", "ws://at390-21.test:8090"];
        ["features", ["identity"]] call EEM_fnc_idSecret;
        uiNamespace setVariable ["EEM_connUrl", _url];
        private _after = (profileNamespace getVariable ["EEM_idSecrets", []]) apply { _x select 0 };
        private _safe = ((count _after) == 16) && {"ws://at390-keep.test:8090" in _after} && {"ws://at390-21.test:8090" in _after};
        ["AT390.capServers", _safe && {(count _kept) == 16} && {!("ws://at390-4.test:8090" in _kept)} && {"ws://at390-5.test:8090" in _kept} && {"ws://at390-20.test:8090" in _kept},
            format ["kept=%1 first=%2 last=%3 secret outlives tried addresses=%4", count _kept, _kept param [0, ""], _kept param [15, ""], _safe]] call EEM_fnc_atCheck;

        // AT391 - the marks. A lobby.state with people (hostile strings included), then one without.
        missionNamespace setVariable ["EEM_myRole", "editor"];
        private _note = "<t color='#ff0000' size='9'>boss</t>" + (toString [13, 10, 7]) + "<br/>";
        for "_i" from 1 to 40 do { _note = _note + "0123456789"; };
        private _hostName = "<img image='\a3\ui_f\data\x.paa'/>" + (toString [9]) + "Ana";
        private _lob = createHashMapFromArray [
            ["kind", "lobby.state"], ["sessionId", _sid],
            ["clients", [createHashMapFromArray [["clientId", "ent_at385aaaaaaaaaaaa"], ["name", "Me"], ["role", "admin"]]]],
            ["people", createHashMapFromArray [
                ["c_new", createHashMapFromArray [["status", "new"]]],
                ["c_ver", createHashMapFromArray [["clientId", "c_ver"], ["status", "verified"], ["firstSeen", 1781438400000], ["visits", 7], ["names", ["Bo", _hostName, 5, "B3", "B4", "B5", "B6"]]]],
                ["c_kno", createHashMapFromArray [["clientId", "c_kno"], ["status", "known"], ["names", ["K"]], ["note", _note]]],
                ["c_unv", createHashMapFromArray [["status", "unverified"], ["visits", -3], ["firstSeen", "yesterday"]]],
                ["c_bad", createHashMapFromArray [["status", "boss"]]],
                ["c_map", "not a record"],
                ["c_" + (_hex + _hex), createHashMapFromArray [["status", "new"]]]
            ]]
        ];
        missionNamespace setVariable ["EEM_presenceCache", [createHashMapFromArray [["clientId", "c_ver"], ["name", "Bo"]]]];
        private _n1 = ["lobby", _lob] call EEM_fnc_people;
        private _role = missionNamespace getVariable ["EEM_myRole", ""];
        private _mk = [["mark", "c_new"] call EEM_fnc_people, ["mark", "c_ver"] call EEM_fnc_people, ["mark", "c_unv"] call EEM_fnc_people, ["mark", "c_bad"] call EEM_fnc_people, ["mark", "nobody"] call EEM_fnc_people];
        private _mkOk = (_mk isEqualTo [(["dock.ppl.mark.new"] call EEM_fnc_tr), (["dock.ppl.mark.verified"] call EEM_fnc_tr), (["dock.ppl.mark.unverified"] call EEM_fnc_tr), "", ""]);
        private _dt = ["detail", "c_ver"] call EEM_fnc_people;
        // Only line breaks between the lines, no other control character; the date read; the name in
        // use (Bo) not repeated under "also named"; markup kept as plain text; no note line, since the
        // server sends none (a note shows only when a row carries one, cut and as plain text).
        private _ctl = { (_x < 32) && {_x != 10} } count (toArray _dt);
        private _noteW = (["dock.ppl.note", ""] call EEM_fnc_tr);
        private _dtOk = (_ctl == 0) && {(_dt find "2026-06-14") >= 0} && {(_dt find "<img image=") >= 0} && {(count _dt) < 600} && {(_dt find "Bo,") < 0} && {(_dt find "B5") < 0} && {(_dt find _noteW) < 0};
        private _dk = ["detail", "c_kno"] call EEM_fnc_people;
        private _dkOk = ((_dk find _noteW) >= 0) && {(_dk find "<t color=") >= 0} && {({ (_x < 32) && {_x != 10} } count (toArray _dk)) == 0} && {(count _dk) < 400};
        private _du = ["detail", "c_unv"] call EEM_fnc_people;
        private _names = ["names"] call EEM_fnc_people;
        // Then a lobby.state without people (demoted, or never host): everything goes, nothing shows.
        private _n2 = ["lobby", createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["clients", []]]] call EEM_fnc_people;
        private _gone = ((["mark", "c_new"] call EEM_fnc_people) isEqualTo "") && {(["detail", "c_ver"] call EEM_fnc_people) isEqualTo ""};
        // Another session's lobby.state is ignored.
        private _n3 = ["lobby", createHashMapFromArray [["kind", "lobby.state"], ["sessionId", "sess_other"], ["people", createHashMapFromArray [["c_new", createHashMapFromArray [["status", "new"]]]]]]] call EEM_fnc_people;
        // The same rows as a list carrying clientId read the same.
        private _nl = ["lobby", createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["people", [createHashMapFromArray [["clientId", "c_lst"], ["status", "new"]], "junk", createHashMapFromArray [["status", "new"]]]]]] call EEM_fnc_people;
        private _lOk = (_nl == 1) && {(["mark", "c_lst"] call EEM_fnc_people) isEqualTo (["dock.ppl.mark.new"] call EEM_fnc_tr)};
        ["AT391.peopleMarks", (_n1 == 4) && {_role isEqualTo "admin"} && {_mkOk} && {_dtOk} && {_dkOk} && {_lOk} && {_du != ""} && {(_du find "1970") < 0} && {"B5" in _names} && {!("B6" in _names)} && {_n2 == 0} && {_gone} && {_n3 == 0} && {(["mark", "c_new"] call EEM_fnc_people) isEqualTo ""},
            format ["kept=%1 role=%2 marks ok=%3 detail ok=%4 (control chars=%5, %6 chars) note only when sent=%7 list form=%8 unverified detail=%9 names=%10 | without people kept=%11", _n1, _role, _mkOk, _dtOk, _ctl, count _dt, _dkOk, _lOk, _du != "", count _names, _n2]] call EEM_fnc_atCheck;

        // AT392 - the name: trimmed, control characters out, 64 at most, only from the host or an admin;
        // a lobby.state for this session renames it here, one for another session does not.
        missionNamespace setVariable ["EEM_myRole", "editor"];
        private _nh = [_sid, "Op Night"] call EEM_fnc_sessTitleSet;
        private _long = "  Op " + (toString [9, 13]) + "Night";
        for "_i" from 1 to 10 do { _long = _long + "0123456789"; };
        _m = [_sid, _long, true] call EEM_fnc_sessTitleSet;
        private _sentT = "";
        if (_m isEqualType createHashMap) then { _sentT = (_m getOrDefault ["settings", createHashMap]) getOrDefault ["title", ""]; };
        private _empty = [_sid, "   ", true] call EEM_fnc_sessTitleSet;
        missionNamespace setVariable ["EEM_sessionTitle", "Before"];
        [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", "sess_other"], ["settings", createHashMapFromArray [["title", "Not mine"]]]]] call EEM_fnc_applySessionSettings;
        private _t1 = missionNamespace getVariable ["EEM_sessionTitle", ""];
        [createHashMapFromArray [["kind", "lobby.state"], ["sessionId", _sid], ["settings", createHashMapFromArray [["title", "After" + (toString [10]) + "dark"]]]]] call EEM_fnc_applySessionSettings;
        private _t2 = missionNamespace getVariable ["EEM_sessionTitle", ""];
        ["AT392.rename", (_nh isEqualTo false) && {(_sentT select [0, 6]) isEqualTo "Op Nig"} && {(count _sentT) == 64} && {_empty isEqualTo false} && {_t1 isEqualTo "Before"} && {_t2 isEqualTo "Afterdark"},
            format ["editor sent=%1 title=%2 chars (starts %3) empty refused=%4 other session=%5 this session=%6", _nh, count _sentT, _sentT select [0, 8], _empty isEqualTo false, _t1, _t2]] call EEM_fnc_atCheck;

        // AT394 - a server never met, while the features still name the last one: the first join asks,
        // through the real builders, and the secret in its answer is kept, so the first visit is
        // protected. The server then turns out not to know identity: forgotten, and not asked again.
        profileNamespace setVariable ["EEM_idSecrets", []];
        missionNamespace setVariable ["EEM_clientId", "ent_at385aaaaaaaaaaaa"];
        missionNamespace setVariable ["EEM_sessionId", ""];
        missionNamespace setVariable ["EEM_serverFeatures", ["mfile"]];
        missionNamespace setVariable ["EEM_serverFeaturesUrl", _url];
        uiNamespace setVariable ["EEM_connUrl", "ws://at394.test:8090"];
        private _j394 = ["sess_at394", "", "", 0] call EEM_fnc_joinMsg;
        [_j394, ""] call EEM_fnc_identityAttach;
        private _asks = (_j394 getOrDefault ["idToken", "absent"]) isEqualTo "";
        missionNamespace setVariable ["EEM_joinAsk", ["sess_at394", diag_tickTime]];
        private _keeps = (["store", createHashMapFromArray [["kind", "identity.state"], ["sessionId", "sess_at394"], ["clientId", "ent_at385aaaaaaaaaaaa"], ["idToken", _idt]]] call EEM_fnc_idSecret) && {(["get"] call EEM_fnc_idSecret) isEqualTo _idt};
        profileNamespace setVariable ["EEM_idSecrets", [["ws://at394.test:8090", ""]]];
        missionNamespace setVariable ["EEM_serverFeaturesUrl", "ws://at394.test:8090"];
        ["features", ["mfile"]] call EEM_fnc_idSecret;
        private _j394b = ["sess_at394", "", "", 0] call EEM_fnc_joinMsg;
        [_j394b, ""] call EEM_fnc_identityAttach;
        uiNamespace setVariable ["EEM_connUrl", _url];
        ["AT394.firstJoinAsks", _asks && {_keeps} && {!("idToken" in _j394b)},
            format ["first join asks=%1 secret of its answer kept=%2 old server asked again=%3", _asks, _keeps, "idToken" in _j394b]] call EEM_fnc_atCheck;

        // Put everything back, the profile included (fn_idSecret saved it while the cases ran).
        missionNamespace setVariable ["EEM_atDrySendAt", _sv select 0];
        missionNamespace setVariable ["EEM_sessionId", _sv select 1];
        missionNamespace setVariable ["EEM_connected", _sv select 2];
        missionNamespace setVariable ["EEM_clientId", _sv select 3];
        missionNamespace setVariable ["EEM_myRole", _sv select 4];
        missionNamespace setVariable ["EEM_joinCodeSid", _sv select 5];
        missionNamespace setVariable ["EEM_serverFeatures", (_sv select 6) select 0];
        missionNamespace setVariable ["EEM_serverFeaturesUrl", (_sv select 7) select 0];
        uiNamespace setVariable ["EEM_connUrl", _sv select 8];
        profileNamespace setVariable ["EEM_idSecrets", _sv select 9];
        uiNamespace setVariable ["EEM_people", (_sv select 10) select 0];
        uiNamespace setVariable ["EEM_cpassPending", (_sv select 11) select 0];
        uiNamespace setVariable ["EEM_cpassAt", (_sv select 12) select 0];
        missionNamespace setVariable ["EEM_sessionTitle", _sv select 13];
        profileNamespace setVariable ["EEM_lastSession", _sv select 14];
        uiNamespace setVariable ["EEM_logTap", (_sv select 15) select 0];
        missionNamespace setVariable ["EEM_lastSent", _sv select 16];
        missionNamespace setVariable ["EEM_presenceCache", (_sv select 17) select 0];
        missionNamespace setVariable ["EEM_joinAsk", _sv select 18];
        missionNamespace setVariable ["EEM_shareUrl", _sv select 19];
        (uiNamespace getVariable ["EEM_errRing", createHashMap]) deleteAt "attest/secret probe";
        saveProfileNamespace;

        // AT393 - and it is: the profile's secrets and last session, the role, the address, the people.
        _ok = ((profileNamespace getVariable ["EEM_idSecrets", []]) isEqualTo (_sv select 9)) && {(profileNamespace getVariable ["EEM_lastSession", []]) isEqualTo (_sv select 14)}
            && {(missionNamespace getVariable ["EEM_myRole", ""]) isEqualTo (_sv select 4)} && {(uiNamespace getVariable ["EEM_connUrl", ""]) isEqualTo (_sv select 8)}
            && {(missionNamespace getVariable ["EEM_sessionId", ""]) isEqualTo (_sv select 1)} && {(missionNamespace getVariable ["EEM_clientId", ""]) isEqualTo (_sv select 3)};
        ["AT393.restored", _ok, format ["secrets=%1 servers, role=%2", count (profileNamespace getVariable ["EEM_idSecrets", []]), missionNamespace getVariable ["EEM_myRole", ""]]] call EEM_fnc_atCheck;
    };
