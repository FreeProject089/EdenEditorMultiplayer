    // Autotest cases AT405-AT417: who may come in (0.7.0 lock, allow-list and invites), on the game side.
    //   AT405 the controls are for the host and admins only, and only on a server that announces
    //         "lock" / "allowList"; a member sees one line saying the session is locked or listed
    //   AT406 each frame leaves with the protocol's shape: lobby.settings { locked | allowList },
    //         allow.get / add { clientId } / remove { personId } / invite / revoke
    //   AT407 an allow.state fixture is kept and shown cleaned: hostile names, bad person ids and
    //         another session's list are not
    //   AT408 every join refusal code (session-locked, server-locked, not-listed, allow-full,
    //         rate-limited) is said in its own words, only for a join that waits, Rejoin kept
    //   AT409 the refusals of the host's own requests are said; "add everyone" says once how many
    //         went in and how many need an invite
    //   AT410 the join input takes an invite (alone, or after the address and code), the join frame
    //         carries it with an idToken, and the secret of a first join by code is kept
    //   AT411 an invite answer: only one this game asked for, of the right shape; shown once, kept
    //         out of every log line, masked in the problem report
    //   AT412 confirmations: list on with members here, Withdraw invites: nothing is sent before yes
    //   AT413 the switches follow the server (lobby.state settings), not the click
    //   AT414 the launch order's invite (the app's join flow): a join order only, of the right shape
    //   AT415 everything touched is back as it was
    //   AT416 the session lists mark a locked or listed session (the server's session rows)
    //   AT417 people-full has its own sentence, rate-limited after wrong invites still fits, and a
    //         banned person back with a new client id gets the ban's message
    // Called from fn_atCoverage. Unscheduled (isNil): the frame pump must not hand a real frame to the
    // same functions halfway through a case. Nothing reaches the server (dry-send window of fn_extCall)
    // and nothing is copied (fn_allow skips the clipboard in that window). The invites are fixtures.
    isNil {
        // [namespace, name, value wrapped in an array so nil survives]
        private _keep = [
            [missionNamespace, "EEM_atDrySendAt"], [missionNamespace, "EEM_sessionId"], [missionNamespace, "EEM_connected"],
            [missionNamespace, "EEM_clientId"], [missionNamespace, "EEM_myRole"], [missionNamespace, "EEM_joinCodeSid"],
            [missionNamespace, "EEM_serverFeatures"], [missionNamespace, "EEM_serverFeaturesUrl"], [uiNamespace, "EEM_connUrl"],
            [missionNamespace, "EEM_presenceCache"], [missionNamespace, "EEM_lastSent"], [missionNamespace, "EEM_joinAsk"],
            [missionNamespace, "EEM_joined"], [missionNamespace, "EEM_listening"], [uiNamespace, "EEM_sessGate"],
            [uiNamespace, "EEM_allowState"], [uiNamespace, "EEM_allowAsk"], [uiNamespace, "EEM_allowShown"],
            [uiNamespace, "EEM_allowAddAll"], [uiNamespace, "EEM_inviteNext"], [uiNamespace, "EEM_joinRefused"],
            [uiNamespace, "EEM_createAskedAt"], [uiNamespace, "EEM_dockConfirm"], [uiNamespace, "EEM_logTap"],
            [uiNamespace, "EEM_dockNoteText"], [uiNamespace, "EEM_dockNoteType"], [missionNamespace, "EEM_menuSession"],
            [missionNamespace, "EEM_sessVis"], [missionNamespace, "EEM_sentRing"],
            [missionNamespace, "EEM_dockLobbies"], [uiNamespace, "EEM_dockBusy"], [missionNamespace, "EEM_atRefusedDry"]
        ];
        private _sv = _keep apply { [(_x select 0) getVariable (_x select 1)] };
        private _svIds = +(profileNamespace getVariable ["EEM_idSecrets", []]);
        private _svLast = +(profileNamespace getVariable ["EEM_lastSession", []]);
        private _sid = "sess_at405";
        private _url = "ws://at405.test:8090";
        private _hex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        private _inv = "eeml_" + _hex;
        private _hex2 = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
        private _inv2 = "eeml_" + _hex2;
        private _me = "ent_at405aaaaaaaaaaaa";
        private _j = createHashMap;
        private _r = false;
        private _s = "";
        private _ok = false;
        private _ring = [];
        // The last frame sent, decoded ("" when none).
        private _last = {
            private _f = missionNamespace getVariable ["EEM_lastSent", ""];
            if (_f isEqualTo "") exitWith { createHashMap };
            private _d = [_f] call EEM_fnc_jsonParse;
            if (isNil "_d") exitWith { createHashMap };
            if (!(_d isEqualType createHashMap)) exitWith { createHashMap };
            _d
        };
        missionNamespace setVariable ["EEM_atDrySendAt", diag_tickTime];
        missionNamespace setVariable ["EEM_sessionId", _sid];
        missionNamespace setVariable ["EEM_connected", true];
        missionNamespace setVariable ["EEM_clientId", _me];
        missionNamespace setVariable ["EEM_joinCodeSid", ""];
        missionNamespace setVariable ["EEM_joined", true];
        missionNamespace setVariable ["EEM_presenceCache", []];
        uiNamespace setVariable ["EEM_connUrl", _url];
        missionNamespace setVariable ["EEM_serverFeaturesUrl", _url];
        { uiNamespace setVariable [_x, []]; } forEach ["EEM_sessGate", "EEM_allowState", "EEM_allowAsk", "EEM_allowShown", "EEM_allowAddAll", "EEM_inviteNext", "EEM_joinRefused", "EEM_dockConfirm"];

        // AT405 - who sees what. No feature: nothing, even for the host. An editor: nothing to manage,
        // nothing sent, the member line instead. An admin on a list-only server: the list, not the lock.
        missionNamespace setVariable ["EEM_serverFeatures", ["identity"]];
        missionNamespace setVariable ["EEM_myRole", "host"];
        private _c0 = ["can"] call EEM_fnc_allow;
        missionNamespace setVariable ["EEM_serverFeatures", ["identity", "lock", "allowList"]];
        missionNamespace setVariable ["EEM_myRole", "editor"];
        missionNamespace setVariable ["EEM_lastSent", ""];
        private _c1 = ["can"] call EEM_fnc_allow;
        private _e1 = (["set", "locked", true] call EEM_fnc_allow) || {["send", "allow.get"] call EEM_fnc_allow};
        private _s1 = missionNamespace getVariable ["EEM_lastSent", ""];
        uiNamespace setVariable ["EEM_sessGate", [_sid, true, false]];
        private _m1 = ["member"] call EEM_fnc_allow;
        uiNamespace setVariable ["EEM_sessGate", [_sid, false, false]];
        private _m1b = ["member"] call EEM_fnc_allow;
        missionNamespace setVariable ["EEM_serverFeatures", ["identity", "allowList"]];
        missionNamespace setVariable ["EEM_myRole", "admin"];
        private _c2 = [["can"] call EEM_fnc_allow, ["feat", "allowList"] call EEM_fnc_allow, ["feat", "lock"] call EEM_fnc_allow];
        uiNamespace setVariable ["EEM_sessGate", [_sid, true, true]];
        private _m2 = ["member"] call EEM_fnc_allow;
        missionNamespace setVariable ["EEM_serverFeatures", ["identity", "lock", "allowList"]];
        ["AT405.gatedByRoleAndFeature", (!_c0) && {!_c1} && {!_e1} && {_s1 == ""} && {_m1 isEqualTo (["dock.allow.memberLocked"] call EEM_fnc_tr)} && {_m1b == ""} && {_c2 isEqualTo [true, true, false]} && {_m2 == ""},
            format ["host no feature=%1 | editor can=%2 sent=%3 line locked=%4 open=%5 | admin list-only can/list/lock=%6 line=%7", _c0, _c1, _s1 != "", _m1 != "", _m1b == "", _c2, _m2 == ""]] call EEM_fnc_atCheck;

        // AT406 - the frames. Each one alone, as the protocol table says.
        missionNamespace setVariable ["EEM_myRole", "host"];
        private _shapes = [];
        ["set", "locked", true] call EEM_fnc_allow;
        _j = call _last;
        _shapes pushBack (((_j getOrDefault ["kind", ""]) isEqualTo "lobby.settings") && {(_j getOrDefault ["sessionId", ""]) isEqualTo _sid} && {((_j getOrDefault ["settings", createHashMap]) isEqualTo (createHashMapFromArray [["locked", true]]))});
        ["set", "allowList", false] call EEM_fnc_allow;
        _j = call _last;
        _shapes pushBack ((_j getOrDefault ["settings", createHashMap]) isEqualTo (createHashMapFromArray [["allowList", false]]));
        { _r = ["send", _x select 0, _x select 1] call EEM_fnc_allow; _j = call _last; _shapes pushBack (_r && {(_j getOrDefault ["kind", ""]) isEqualTo (_x select 0)} && {(_j getOrDefault ["sessionId", ""]) isEqualTo _sid} && {((_x select 2) isEqualTo "") || {(_j getOrDefault [_x select 2, ""]) isEqualTo (_x select 1)}}); } forEach [
            ["allow.get", "", ""], ["allow.add", "ent_bob0000000000000", "clientId"], ["allow.remove", "per_0123456789abcdef", "personId"],
            ["allow.invite", "", ""], ["allow.revoke", "", ""]
        ];
        missionNamespace setVariable ["EEM_lastSent", ""];
        private _refused = [["set", "title", true] call EEM_fnc_allow, ["set", "locked", "yes"] call EEM_fnc_allow, ["send", "allow.remove", "ent_bob"] call EEM_fnc_allow, ["send", "allow.add", ""] call EEM_fnc_allow, ["send", "allow.drop"] call EEM_fnc_allow];
        private _s6 = missionNamespace getVariable ["EEM_lastSent", ""];
        ["AT406.frameShapes", (({_x} count _shapes) == 7) && {({_x} count _refused) == 0} && {_s6 == ""},
            format ["shapes ok=%1 of 7 %2 | refused=%3 of 5, sent=%4", {_x} count _shapes, _shapes, ({!_x} count _refused), _s6 != ""]] call EEM_fnc_atCheck;

        // AT407 - allow.state through the real frame path. A name with a bidi override and a line feed,
        // a person id of the wrong shape, then another session's list that must not replace it.
        private _bidi = toString [8238];
        private _nl = toString [10];
        _s = format ['[{"v":1,"kind":"allow.state","sessionId":"%1","locked":false,"allowList":true,"people":[{"personId":"per_0123456789abcdef","name":"An%2n%3x","addedAt":1797000000000,"by":"Ho%2st"},{"personId":"per_XYZ","name":"Eve","addedAt":1,"by":"Host"},{"personId":"per_fedcba9876543210","name":"Bob","addedAt":1797000000001,"by":"Host"}],"invites":2}]', _sid, _bidi, "\n"];
        [_s] call EEM_fnc_onNetFrame;
        private _rows = ["rows"] call EEM_fnc_allow;
        [createHashMapFromArray [["kind", "allow.state"], ["sessionId", "sess_other"], ["people", []], ["invites", 0], ["allowList", false]]] call EEM_fnc_dispatchMsg;
        private _rows2 = ["rows"] call EEM_fnc_allow;
        private _info = ["info"] call EEM_fnc_allow;
        private _clean = (count _rows) == 2 && {((_rows select 0) select 2) isEqualTo "per_0123456789abcdef"} && {(((_rows select 0) select 0) find _bidi) < 0} && {(((_rows select 0) select 0) find _nl) < 0} && {(((_rows select 0) select 0) find "Ann") >= 0};
        ["AT407.stateShownClean", _clean && {_rows2 isEqualTo _rows} && {_info isEqualTo (["dock.allow.infoCount", 2, 2] call EEM_fnc_tr)} && {(["gates"] call EEM_fnc_allow) isEqualTo [false, true]},
            format ["rows=%1 clean=%2 other session ignored=%3 info=%4 gates=%5", count _rows, _clean, _rows2 isEqualTo _rows, _info, ["gates"] call EEM_fnc_allow]] call EEM_fnc_atCheck;

        // AT408 - the join refusals, each with its own sentence, only while a join waits.
        missionNamespace setVariable ["EEM_joined", false];
        profileNamespace setVariable ["EEM_lastSession", [_url, _sid, "AT408", worldName]];
        private _said = [];
        {
            missionNamespace setVariable ["EEM_joinAsk", [_sid, diag_tickTime]];
            uiNamespace setVariable ["EEM_joinRefused", []];
            [createHashMapFromArray [["v", 1], ["kind", "error"], ["code", _x select 0], ["detail", "fixture"]]] call EEM_fnc_dispatchMsg;
            _r = uiNamespace getVariable ["EEM_joinRefused", []];
            _said pushBack (((count _r) == 3) && {(_r select 0) isEqualTo (_x select 0)} && {(_r select 1) isEqualTo ([_x select 1] call EEM_fnc_tr)} && {(missionNamespace getVariable ["EEM_joinAsk", [1]]) isEqualTo []} && {(uiNamespace getVariable ["EEM_dockNoteText", ""]) isEqualTo ([_x select 1] call EEM_fnc_tr)});
        } forEach [["session-locked", "msg.join.sessionLocked"], ["server-locked", "msg.join.serverLocked"], ["not-listed", "msg.join.notListed"], ["allow-full", "msg.join.allowFull"], ["rate-limited", "msg.join.rateLimited"]];
        // No join waiting: not a join's answer.
        missionNamespace setVariable ["EEM_joinAsk", []];
        uiNamespace setVariable ["EEM_joinRefused", []];
        uiNamespace setVariable ["EEM_allowAsk", []];
        private _idle = ["error", createHashMapFromArray [["code", "not-listed"]]] call EEM_fnc_allow;
        // A create refused by a locked server is said too.
        uiNamespace setVariable ["EEM_createAskedAt", diag_tickTime];
        private _cre = ["error", createHashMapFromArray [["code", "server-locked"]]] call EEM_fnc_allow;
        private _keptLast = (profileNamespace getVariable ["EEM_lastSession", []]) isEqualTo [_url, _sid, "AT408", worldName];
        ["AT408.joinRefusalsSaid", (({_x} count _said) == 5) && {!_idle} && {_cre} && {_keptLast},
            format ["said=%1 of 5 %2 | idle handled=%3 | create said=%4 | Rejoin kept=%5", {_x} count _said, _said, _idle, _cre, _keptLast]] call EEM_fnc_atCheck;
        missionNamespace setVariable ["EEM_joined", true];

        // AT409 - refusals of the host's own requests, then an "add everyone" run with two members
        // who proved no identity.
        private _own = [];
        {
            uiNamespace setVariable ["EEM_allowAsk", ["allow.add", diag_tickTime, _sid]];
            uiNamespace setVariable ["EEM_dockNoteText", ""];
            _r = ["error", createHashMapFromArray [["code", _x select 0]]] call EEM_fnc_allow;
            _own pushBack (_r && {(uiNamespace getVariable ["EEM_dockNoteText", ""]) isEqualTo ([_x select 1] call EEM_fnc_tr)});
        } forEach [["lobby-denied", "dock.allow.err.denied"], ["not-verified", "dock.allow.err.notVerified"], ["unknown-client", "dock.allow.err.unknownClient"], ["unknown-person", "dock.allow.err.unknownPerson"], ["allow-full", "dock.allow.err.full"], ["rate-limited", "dock.allow.err.rateLimited"]];
        uiNamespace setVariable ["EEM_allowAsk", ["allow.add", diag_tickTime - 60, _sid]];
        private _stale = ["error", createHashMapFromArray [["code", "not-verified"]]] call EEM_fnc_allow;
        missionNamespace setVariable ["EEM_presenceCache", [
            createHashMapFromArray [["clientId", _me], ["name", "Me"]], createHashMapFromArray [["clientId", "ent_b1"], ["name", "B1"]],
            createHashMapFromArray [["clientId", "ent_b2"], ["name", "B2"]], createHashMapFromArray [["clientId", "ent_b3"], ["name", "B3"]]
        ]];
        missionNamespace setVariable ["EEM_sentRing", []];
        private _n = ["addAll"] call EEM_fnc_allow;
        _ring = (missionNamespace getVariable ["EEM_sentRing", []]) apply { [_x] call EEM_fnc_jsonParse };
        private _adds = { (_x isEqualType createHashMap) && {(_x getOrDefault ["kind", ""]) isEqualTo "allow.add"} && {(_x getOrDefault ["clientId", ""]) in ["ent_b1", "ent_b2", "ent_b3"]} } count _ring;
        uiNamespace setVariable ["EEM_dockNoteText", ""];
        ["state", createHashMapFromArray [["sessionId", _sid], ["people", []], ["invites", 0], ["allowList", true]]] call EEM_fnc_allow;
        ["error", createHashMapFromArray [["code", "not-verified"]]] call EEM_fnc_allow;
        private _mid = uiNamespace getVariable ["EEM_dockNoteText", ""];
        ["error", createHashMapFromArray [["code", "not-verified"]]] call EEM_fnc_allow;
        private _end = uiNamespace getVariable ["EEM_dockNoteText", ""];
        ["AT409.ownRefusalsAndAddAll", (({_x} count _own) == 6) && {!_stale} && {_n == 3} && {_adds == 3} && {_mid == ""} && {_end isEqualTo (["dock.allow.addAllSome", 1, 2] call EEM_fnc_tr)} && {(uiNamespace getVariable ["EEM_allowAddAll", [1]]) isEqualTo []},
            format ["said=%1 of 6 %2 stale handled=%3 | add everyone sent=%4 frames=%5 said early=%6 summary ok=%7", {_x} count _own, _own, _stale, _n, _adds, _mid != "", _end isEqualTo (["dock.allow.addAllSome", 1, 2] call EEM_fnc_tr)]] call EEM_fnc_atCheck;

        // AT410 - the join input. An invite alone is an invite, never a code; after an address and a
        // code it rides with them; a near miss is neither. Then the join frame and the secret.
        private _p1 = ["parse", _inv] call EEM_fnc_dockInvite;
        private _p2 = ["parse", format ["Join me: ws://192.168.1.20:8090 code ABC123 on Altis. %1", _inv]] call EEM_fnc_dockInvite;
        private _p3 = ["parse", "eeml_" + (_hex select [0, 63])] call EEM_fnc_dockInvite;
        private _p4 = ["parse", "ABC123"] call EEM_fnc_dockInvite;
        private _parseOk = ((_p1 get "invite") isEqualTo _inv) && {(_p1 get "code") == ""}
            && {(_p2 get "invite") isEqualTo _inv} && {(_p2 get "code") isEqualTo "ABC123"} && {(_p2 get "urls") isEqualTo ["ws://192.168.1.20:8090"]}
            && {(_p3 get "invite") == ""} && {(_p4 get "code") isEqualTo "ABC123"} && {(_p4 get "invite") == ""};
        // A first join to an address this game never met, with an invite: idToken "" is sent anyway.
        profileNamespace setVariable ["EEM_idSecrets", []];
        missionNamespace setVariable ["EEM_serverFeatures", []];
        missionNamespace setVariable ["EEM_sessionId", ""];
        missionNamespace setVariable ["EEM_menuSession", ""];
        missionNamespace setVariable ["EEM_joined", false];
        private _pend = ["pend", _inv] call EEM_fnc_allow;
        private _jm = ["", "ABC123", "", 0] call EEM_fnc_joinMsg;
        [_jm, ""] call EEM_fnc_identityAttach;
        private _frameOk = ((_jm getOrDefault ["invite", ""]) isEqualTo _inv) && {(_jm getOrDefault ["idToken", 0]) isEqualTo ""};
        // Without an invite, an address that answered without "identity" gets nothing (the old frame).
        uiNamespace setVariable ["EEM_inviteNext", []];
        profileNamespace setVariable ["EEM_idSecrets", []];
        private _jm2 = ["", "ABC123", "", 0] call EEM_fnc_joinMsg;
        [_jm2, ""] call EEM_fnc_identityAttach;
        private _plainOk = !("invite" in _jm2) && {!("idToken" in _jm2)};
        // identity.state comes before session.state: the join by code waits, so the secret is kept.
        ["pend", _inv] call EEM_fnc_allow;
        _jm = ["", "ABC123", "", 0] call EEM_fnc_joinMsg;
        [_jm, ""] call EEM_fnc_identityAttach;
        private _idt = "eemid_" + _hex2;
        [createHashMapFromArray [["kind", "identity.state"], ["sessionId", _sid], ["clientId", _me], ["idToken", _idt]]] call EEM_fnc_dispatchMsg;
        private _kept = (["get"] call EEM_fnc_idSecret) isEqualTo _idt;
        // The session.state that follows spends the invite here.
        ["joined"] call EEM_fnc_allow;
        private _spent = (["next"] call EEM_fnc_allow) == "";
        missionNamespace setVariable ["EEM_sessionId", _sid];
        missionNamespace setVariable ["EEM_joined", true];
        missionNamespace setVariable ["EEM_joinAsk", []];
        missionNamespace setVariable ["EEM_serverFeatures", ["identity", "lock", "allowList"]];
        ["AT410.inviteInJoinInput", _parseOk && {_pend} && {_frameOk} && {_plainOk} && {_kept} && {_spent},
            format ["parse=%1 pend=%2 frame invite+idToken=%3 no invite no idToken=%4 secret kept=%5 spent=%6", _parseOk, _pend, _frameOk, _plainOk, _kept, _spent]] call EEM_fnc_atCheck;

        // AT411 - an invite made for a friend.
        uiNamespace setVariable ["EEM_allowAsk", []];
        uiNamespace setVariable ["EEM_allowShown", []];
        private _i1 = ["invite", createHashMapFromArray [["sessionId", _sid], ["invite", _inv2], ["expiresAt", 1]]] call EEM_fnc_allow;
        uiNamespace setVariable ["EEM_allowAsk", ["allow.invite", diag_tickTime, _sid]];
        private _i2 = ["invite", createHashMapFromArray [["sessionId", _sid], ["invite", "eeml_" + (toUpper _hex2)], ["expiresAt", 1]]] call EEM_fnc_allow;
        private _i3 = ["invite", createHashMapFromArray [["sessionId", "sess_other"], ["invite", _inv2], ["expiresAt", 1]]] call EEM_fnc_allow;
        uiNamespace setVariable ["EEM_logTap", []];
        private _i4 = ["invite", createHashMapFromArray [["sessionId", _sid], ["invite", _inv2], ["expiresAt", 1]]] call EEM_fnc_allow;
        ["warn", "attest", "invite probe", ["detail", "x " + _inv2]] call EEM_fnc_log;
        private _tap = uiNamespace getVariable ["EEM_logTap", []];
        uiNamespace setVariable ["EEM_logTap", nil];
        private _inLog = { (_x find (_hex2 select [0, 24])) >= 0 } count _tap;
        private _shown = ["info"] call EEM_fnc_allow;
        private _shownOk = ((_shown find _inv2) >= 0) && {(uiNamespace getVariable ["EEM_dockNoteText", ""]) isEqualTo (["dock.allow.invited"] call EEM_fnc_tr)} && {((uiNamespace getVariable ["EEM_dockNoteText", ""]) find _hex2) < 0};
        private _masked = ((["secrets"] call EEM_fnc_diagState) find _inv2) >= 0;
        // Two minutes later it is gone from the card.
        _r = uiNamespace getVariable ["EEM_allowShown", []];
        _r set [1, diag_tickTime - 200];
        private _gone = ((["info"] call EEM_fnc_allow) find _inv2) < 0;
        (uiNamespace getVariable ["EEM_errRing", createHashMap]) deleteAt "attest/invite probe";
        ["AT411.inviteShownOnce", (!_i1) && {!_i2} && {!_i3} && {_i4} && {(count _tap) >= 2} && {_inLog == 0} && {_shownOk} && {_masked} && {_gone},
            format ["unasked=%1 bad shape=%2 other session=%3 asked=%4 | log lines=%5 with the invite=%6 | shown=%7 masked in report=%8 gone after 2 min=%9", _i1, _i2, _i3, _i4, count _tap, _inLog, _shownOk, _masked, _gone]] call EEM_fnc_atCheck;

        // AT412 - nothing is sent before yes. List on with three others here: a question, no frame;
        // No: still nothing. Yes: lobby.settings, then the second question, still no add; Yes: three adds.
        uiNamespace setVariable ["EEM_sessGate", [_sid, false, false]];
        uiNamespace setVariable ["EEM_dockConfirm", []];
        missionNamespace setVariable ["EEM_sentRing", []];
        ["allowList"] call EEM_fnc_dockAct;
        private _q1 = (uiNamespace getVariable ["EEM_dockConfirm", []]) param [0, ""];
        private _n1 = count (missionNamespace getVariable ["EEM_sentRing", []]);
        ["confirmNo"] call EEM_fnc_dockAct;
        private _n2 = count (missionNamespace getVariable ["EEM_sentRing", []]);
        ["allowList"] call EEM_fnc_dockAct;
        ["confirmYes"] call EEM_fnc_dockAct;
        _j = call _last;
        private _onSent = ((_j getOrDefault ["kind", ""]) isEqualTo "lobby.settings") && {(_j getOrDefault ["settings", createHashMap]) isEqualTo (createHashMapFromArray [["allowList", true]])};
        private _q2 = (uiNamespace getVariable ["EEM_dockConfirm", []]) param [0, ""];
        private _n3 = count (missionNamespace getVariable ["EEM_sentRing", []]);
        uiNamespace setVariable ["EEM_allowAsk", []];
        ["confirmYes"] call EEM_fnc_dockAct;
        _ring = (missionNamespace getVariable ["EEM_sentRing", []]) apply { [_x] call EEM_fnc_jsonParse };
        private _n4 = { (_x isEqualType createHashMap) && {(_x getOrDefault ["kind", ""]) isEqualTo "allow.add"} } count _ring;
        // Withdraw invites: asked, nothing sent until yes.
        missionNamespace setVariable ["EEM_sentRing", []];
        ["allowRevoke"] call EEM_fnc_dockAct;
        private _q3 = (uiNamespace getVariable ["EEM_dockConfirm", []]) param [0, ""];
        private _n5 = count (missionNamespace getVariable ["EEM_sentRing", []]);
        ["confirmYes"] call EEM_fnc_dockAct;
        _j = call _last;
        private _revOk = (_j getOrDefault ["kind", ""]) isEqualTo "allow.revoke";
        // List already on: one click turns it off, no question.
        uiNamespace setVariable ["EEM_sessGate", [_sid, false, true]];
        uiNamespace setVariable ["EEM_dockConfirm", []];
        ["allowList"] call EEM_fnc_dockAct;
        _j = call _last;
        private _offOk = ((uiNamespace getVariable ["EEM_dockConfirm", []]) isEqualTo []) && {(_j getOrDefault ["settings", createHashMap]) isEqualTo (createHashMapFromArray [["allowList", false]])};
        uiNamespace setVariable ["EEM_allowAddAll", []];
        ["AT412.nothingBeforeYes", (_q1 isEqualTo "allowListGo") && {_n1 == 0} && {_n2 == 0} && {_onSent} && {_q2 isEqualTo "allowAddAllGo"} && {_n3 == 1} && {_n4 == 3} && {_q3 isEqualTo "allowRevokeGo"} && {_n5 == 0} && {_revOk} && {_offOk},
            format ["list on asked=%1 sent=%2/after No %3 | yes: settings=%4 then asked=%5 sent=%6 | yes: adds=%7 | withdraw asked=%8 sent=%9", _q1, _n1, _n2, _onSent, _q2, _n3, _n4, _q3, _n5] + format [" revoke after yes=%1 | off in one click=%2", _revOk, _offOk]] call EEM_fnc_atCheck;

        // AT413 - the server's word. A click changes nothing on screen; lobby.state does.
        uiNamespace setVariable ["EEM_sessGate", [_sid, false, false]];
        ["allowLock"] call EEM_fnc_dockAct;
        private _afterClick = ["gates"] call EEM_fnc_allow;
        [createHashMapFromArray [["v", 1], ["kind", "lobby.state"], ["sessionId", _sid], ["settings", createHashMapFromArray [["locked", true], ["allowList", false]]]]] call EEM_fnc_applySessionSettings;
        private _afterState = ["gates"] call EEM_fnc_allow;
        // A settings frame without the two fields leaves them as they are.
        [createHashMapFromArray [["v", 1], ["kind", "lobby.state"], ["sessionId", _sid], ["settings", createHashMapFromArray [["maxPlayers", 8]]]]] call EEM_fnc_applySessionSettings;
        private _afterOther = ["gates"] call EEM_fnc_allow;
        ["AT413.switchesFollowServer", (_afterClick isEqualTo [false, false]) && {_afterState isEqualTo [true, false]} && {_afterOther isEqualTo [true, false]} && {(["badge"] call EEM_fnc_allow) isEqualTo (["dock.allow.st.locked"] call EEM_fnc_tr)},
            format ["after click=%1 after lobby.state=%2 after other settings=%3", _afterClick, _afterState, _afterOther]] call EEM_fnc_atCheck;

        // AT414 - the app's join order may carry an invite (app-native core/intent.rs `invite`).
        private _o1 = [format ['{"role":"join","code":"ABC123","invite":"%1"}', _inv]] call EEM_fnc_intentParse;
        private _o2 = [format ['{"role":"host","invite":"%1"}', _inv]] call EEM_fnc_intentParse;
        private _o3 = [format ['{"role":"join","sessionId":"sess_at414","invite":"%1"}', "eeml_" + (toUpper _hex)]] call EEM_fnc_intentParse;
        private _o4 = [format ['{"role":"join","invite":"%1"}', _inv]] call EEM_fnc_intentParse;
        ["AT414.intentInvite", ((_o1 getOrDefault ["invite", ""]) isEqualTo _inv) && {!("invite" in _o2)} && {!("invite" in _o3)} && {!("invite" in _o4)},
            format ["join+code=%1 host=%2 bad shape=%3 no session=%4", "invite" in _o1, "invite" in _o2, "invite" in _o3, "invite" in _o4]] call EEM_fnc_atCheck;

        // AT416 - the lists (Eden's public sessions and the main menu read the same rows): a locked
        // and a listed session say so, an open one says nothing more.
        [createHashMapFromArray [["kind", "ui.result"], ["reqId", 4242], ["ok", true], ["data", createHashMapFromArray [["lobbies", [
            createHashMapFromArray [["sessionId", "sess_l1"], ["title", "L1"], ["locked", true], ["allowList", false]],
            createHashMapFromArray [["sessionId", "sess_l2"], ["title", "L2"], ["locked", false], ["allowList", true]],
            createHashMapFromArray [["sessionId", "sess_l3"], ["title", "L3"]]
        ]]]]]] call EEM_fnc_dockTap;
        private _lr = (missionNamespace getVariable ["EEM_dockLobbies", []]) apply { _x select 0 };
        private _tLk = "[" + (["dock.sess.locked"] call EEM_fnc_tr) + "]";
        private _tLs = "[" + (["dock.sess.listed"] call EEM_fnc_tr) + "]";
        private _lmOk = ((count _lr) == 3) && {((_lr select 0) find _tLk) >= 0} && {((_lr select 0) find _tLs) < 0} && {((_lr select 1) find _tLs) >= 0} && {((_lr select 1) find _tLk) < 0} && {((_lr select 2) find _tLk) < 0} && {((_lr select 2) find _tLs) < 0};
        ["AT416.listMarksLock", _lmOk, format ["rows=%1 %2", count _lr, _lr]] call EEM_fnc_atCheck;

        // AT417 - the server's own answers, details as server-rs words them. people-full (a good invite,
        // but no room for one more person) has its own sentence, not allow-full's; rate-limited after
        // wrong invites gets the one sentence that fits both of its causes; a banned person back with a
        // new client id gets the ban's message, not a join-refusal line.
        missionNamespace setVariable ["EEM_joined", false];
        private _pf = [];
        {
            missionNamespace setVariable ["EEM_joinAsk", [_sid, diag_tickTime]];
            uiNamespace setVariable ["EEM_joinRefused", []];
            [createHashMapFromArray [["v", 1], ["kind", "error"], ["code", _x select 0], ["detail", _x select 2]]] call EEM_fnc_dispatchMsg;
            _r = uiNamespace getVariable ["EEM_joinRefused", []];
            _pf pushBack (((count _r) == 3) && {(_r select 0) isEqualTo (_x select 0)} && {(_r select 1) isEqualTo ([_x select 1] call EEM_fnc_tr)});
        } forEach [
            ["people-full", "msg.join.peopleFull", "this server's record of people is full of people it keeps; its owner has to make room (console, People)"],
            ["rate-limited", "msg.join.rateLimited", "too many failed joins, wait a minute"]
        ];
        private _pfOwn = !((["msg.join.peopleFull"] call EEM_fnc_tr) isEqualTo (["msg.join.allowFull"] call EEM_fnc_tr));
        missionNamespace setVariable ["EEM_joinAsk", [_sid, diag_tickTime]];
        missionNamespace setVariable ["EEM_atRefusedDry", ""];
        uiNamespace setVariable ["EEM_joinRefused", []];
        [createHashMapFromArray [["v", 1], ["kind", "error"], ["code", "banned"], ["sessionId", _sid], ["detail", "you were removed from this session; the host or an admin can let you back (the ban ends in 42 min)"]]] call EEM_fnc_dispatchMsg;
        private _bn = [(missionNamespace getVariable ["EEM_atRefusedDry", ""]) isEqualTo "banned", (uiNamespace getVariable ["EEM_joinRefused", [1]]) isEqualTo [], (missionNamespace getVariable ["EEM_joinAsk", [1]]) isEqualTo []];
        ["AT417.serverRefusalsSaid", (({_x} count _pf) == 2) && {_pfOwn} && {({_x} count _bn) == 3},
            format ["people-full / rate-limited said=%1 | own sentence=%2 | banned final / no join line / wait ended=%3", _pf, _pfOwn, _bn]] call EEM_fnc_atCheck;

        // Put everything back, the profile included.
        { (_x select 0) setVariable [_x select 1, (_sv select _forEachIndex) select 0]; } forEach _keep;
        profileNamespace setVariable ["EEM_idSecrets", _svIds];
        profileNamespace setVariable ["EEM_lastSession", _svLast];
        saveProfileNamespace;

        // AT415 - and it is.
        _ok = ((profileNamespace getVariable ["EEM_idSecrets", []]) isEqualTo _svIds) && {(profileNamespace getVariable ["EEM_lastSession", []]) isEqualTo _svLast}
            && {(missionNamespace getVariable ["EEM_clientId", ""]) isEqualTo ((_sv select 3) param [0, ""])} && {(["next"] call EEM_fnc_allow) == ""};
        ["AT415.restored", _ok, format ["secrets=%1 servers, last session kept=%2", count (profileNamespace getVariable ["EEM_idSecrets", []]), (profileNamespace getVariable ["EEM_lastSession", []]) isEqualTo _svLast]] call EEM_fnc_atCheck;
    };
