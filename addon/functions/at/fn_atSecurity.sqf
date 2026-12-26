    // Autotest cases AT320-AT323, AT470-AT477: the client-side security checks of 0.7.0.
    //   AT320 scripts a session shares run here only with this PC's consent (fn_codeConsent)
    //   AT321 the extension refuses hosting and app commands while a preview runs (preview.state)
    //   AT322 fragment reassembly caps by the kind of the message, refused early (fn_fragFeed)
    //   AT470 a resume token goes back only to the server that gave it (fn_resumeAt)
    //   AT471 so does the creator token of a launch order (fn_srvSame)
    //   AT472 a reload the server puts off is asked again, another refused request is not
    //   AT473-AT477 a member back through another address: the join waits for the server's proof (fn_seatProof)
    //   AT323 the safety copy reads code per call, never by turning the global gate on (fn_hashAny)
    // Called from fn_atCoverage. Every state touched is put back, every entity made is deleted; nothing is sent.

    // AT320 - consent. Unscheduled: the pump must not handle a frame while the gate is moved here.
    isNil {
        private _sv = [];
        _sv = [
            missionNamespace getVariable ["EEM_sessionId", ""], missionNamespace getVariable ["EEM_allowInit", false],
            missionNamespace getVariable ["EEM_allowInitServer", false], missionNamespace getVariable ["EEM_allowInitKnown", false],
            missionNamespace getVariable ["EEM_joined", false], uiNamespace getVariable ["EEM_connUrl", ""],
            +(profileNamespace getVariable ["EEM_codeConsent", []]), +(uiNamespace getVariable ["EEM_codeAskedKeys", []]),
            uiNamespace getVariable ["EEM_dockConfirm", []], missionNamespace getVariable ["EEM_dockOpen", false]
        ];
        missionNamespace setVariable ["EEM_joined", false];
        missionNamespace setVariable ["EEM_sessionId", "at320_sess"];
        uiNamespace setVariable ["EEM_connUrl", "ws://AT320.test:8090"];
        uiNamespace setVariable ["EEM_dockConfirm", []];
        private _k320 = ["key"] call EEM_fnc_codeConsent;
        // a: the session shares, this PC never answered: off here, and asked once.
        private _m320 = createHashMapFromArray [["kind", "lobby.state"], ["settings", createHashMapFromArray [["allowInit", true]]]];
        missionNamespace setVariable ["EEM_allowInitKnown", false];
        [_m320] call EEM_fnc_applySessionSettings;
        private _a1 = missionNamespace getVariable ["EEM_allowInit", true];
        private _a1s = missionNamespace getVariable ["EEM_allowInitServer", false];
        private _cf = uiNamespace getVariable ["EEM_dockConfirm", []];
        private _asked = (_cf isEqualType []) && {(count _cf) >= 2} && {(_cf select 0) isEqualTo "codeAcceptGo"} && {(_cf select 1) isEqualTo _k320};
        uiNamespace setVariable ["EEM_dockConfirm", []];
        private _again = ["ask"] call EEM_fnc_codeConsent;
        ["AT320a.sharedNotAccepted", (_k320 isEqualTo "ws://at320.test:8090|at320_sess") && {_a1 isEqualTo false} && {_a1s isEqualTo true} && {_asked} && {_again isEqualTo false}, format ["key=%1 effective=%2 shared=%3 asked=%4 askedAgain=%5", _k320, _a1, _a1s, _asked, _again]] call EEM_fnc_atCheck;
        // b: accepted: on here, remembered in the profile, and the extension says on for this session.
        ["set", true] call EEM_fnc_codeConsent;
        private _b1 = missionNamespace getVariable ["EEM_allowInit", false];
        private _ext = "EEM" callExtension ["mfile.allowCode", ["1", "at320_sess"]];
        private _e1 = "";
        if ((_ext isEqualType []) && {(count _ext) > 0}) then { _e1 = _ext select 0; };
        ["AT320b.accepted", (_b1 isEqualTo true) && {(["answered"] call EEM_fnc_codeConsent) isEqualTo true} && {_e1 in ["on", ""]}, format ["effective=%1 ext=%2 (empty when the extension is not loaded)", _b1, _ext]] call EEM_fnc_atCheck;
        // c: the session stops sharing: off, the consent kept for later.
        [createHashMapFromArray [["kind", "lobby.state"], ["settings", createHashMapFromArray [["allowInit", false]]]]] call EEM_fnc_applySessionSettings;
        private _c1 = missionNamespace getVariable ["EEM_allowInit", true];
        ["AT320c.notShared", (_c1 isEqualTo false) && {(["get"] call EEM_fnc_codeConsent) isEqualTo true}, format ["effective=%1", _c1]] call EEM_fnc_atCheck;
        // d: another session on the same server: no consent carried over.
        missionNamespace setVariable ["EEM_sessionId", "at320_other"];
        [_m320] call EEM_fnc_applySessionSettings;
        private _d1 = missionNamespace getVariable ["EEM_allowInit", true];
        uiNamespace setVariable ["EEM_dockConfirm", []];
        ["AT320d.otherSession", (_d1 isEqualTo false) && {(["get"] call EEM_fnc_codeConsent) isEqualTo false}, format ["effective=%1", _d1]] call EEM_fnc_atCheck;
        // Put everything back, the extension included (apply tells it for the real session).
        missionNamespace setVariable ["EEM_sessionId", _sv select 0];
        missionNamespace setVariable ["EEM_allowInitServer", _sv select 2];
        missionNamespace setVariable ["EEM_allowInitKnown", _sv select 3];
        uiNamespace setVariable ["EEM_connUrl", _sv select 5];
        profileNamespace setVariable ["EEM_codeConsent", _sv select 6];
        uiNamespace setVariable ["EEM_codeAskedKeys", _sv select 7];
        uiNamespace setVariable ["EEM_dockConfirm", _sv select 8];
        ["apply"] call EEM_fnc_codeConsent;
        missionNamespace setVariable ["EEM_allowInit", _sv select 1];
        missionNamespace setVariable ["EEM_joined", _sv select 4];
        if (!((_sv select 9) isEqualTo true)) then { [false] call EEM_fnc_dockShow; };
    };

    // AT321 - the preview latch. hosting.mode with a bad mode changes nothing either way: refused
    // as error:preview while latched, error:bad-mode once lowered.
    private _r321 = "EEM" callExtension ["preview.state", ["1"]];
    private _h321 = "EEM" callExtension ["hosting.mode", ["at321"]];
    "EEM" callExtension ["preview.state", ["0"]];
    private _l321 = "EEM" callExtension ["hosting.mode", ["at321"]];
    uiNamespace setVariable ["EEM_extPreview", false];
    private _s321 = "EEM" callExtension ["server.token", []];
    private _v321 = { if ((_this isEqualType []) && {(count _this) > 0}) then { _this select 0 } else { "" } };
    if ((_r321 call _v321) == "") then {
        ["AT321.previewLatch", false, "no extension", "the extension is not loaded in this run"] call EEM_fnc_atCheck;
    } else {
        ["AT321.previewLatch", ((_h321 call _v321) == "error:preview") && {(_l321 call _v321) == "error:bad-mode"} && {(_s321 call _v321) == "error:refused"}, format ["latched=%1 lowered=%2 server.token=%3", _h321, _l321, (_s321 call _v321) select [0, 14]]] call EEM_fnc_atCheck;
    };

    // AT322 - fragment caps. Parts are 3200 characters, like the server's.
    private _svF = missionNamespace getVariable ["EEM_frags", createHashMap];
    private _svR = missionNamespace getVariable ["EEM_fragRefused", []];
    missionNamespace setVariable ["EEM_frags", createHashMap];
    missionNamespace setVariable ["EEM_fragRefused", []];
    private _pad = [];
    _pad resize 3200;
    _pad = toString (_pad apply { 120 });
    private _mk = { params ["_id", "_i", "_n", "_kind"]; createHashMapFromArray [["kind", "frag"], ["fragId", _id], ["i", _i], ["n", _n], ["part", (format ["{""v"":1,""kind"":""%1"",", _kind] + _pad) select [0, 3200]]] };
    // a: a small kind announcing 1.2 MB is refused at its first part, and its later parts too.
    private _a322 = [["at322a", 0, 400, "lobby.state"] call _mk] call EEM_fnc_fragFeed;
    private _a322b = [["at322a", 1, 400, "lobby.state"] call _mk] call EEM_fnc_fragFeed;
    private _aIn = "frag:at322a" in (missionNamespace getVariable ["EEM_frags", createHashMap]);
    private _aRef = "frag:at322a" in (missionNamespace getVariable ["EEM_fragRefused", []]);
    // b: a mission-sized kind of the same size is kept.
    [["at322b", 0, 400, "session.state"] call _mk] call EEM_fnc_fragFeed;
    private _bIn = "frag:at322b" in (missionNamespace getVariable ["EEM_frags", createHashMap]);
    // c: past 8 MiB even for a mission-sized kind: refused at its first part.
    [["at322c", 0, 2700, "session.state"] call _mk] call EEM_fnc_fragFeed;
    private _cRef = "frag:at322c" in (missionNamespace getVariable ["EEM_fragRefused", []]);
    // d: a small message in two parts still comes back whole.
    private _d1 = createHashMapFromArray [["kind", "frag"], ["fragId", "at322d"], ["i", 0], ["n", 2], ["part", "{""v"":1,""kind"":""lobby.state"","]];
    private _d2 = createHashMapFromArray [["kind", "frag"], ["fragId", "at322d"], ["i", 1], ["n", 2], ["part", """x"":1}"]];
    [_d1] call EEM_fnc_fragFeed;
    private _dOut = [_d2] call EEM_fnc_fragFeed;
    missionNamespace setVariable ["EEM_frags", _svF];
    missionNamespace setVariable ["EEM_fragRefused", _svR];
    ["AT322.fragCaps", (_a322 isEqualTo "") && {_a322b isEqualTo ""} && {!_aIn} && {_aRef} && {_bIn} && {_cRef} && {_dOut isEqualTo "{""v"":1,""kind"":""lobby.state"",""x"":1}"}, format ["smallRefused=%1/%2 bigKept=%3 over8MiBRefused=%4 twoParts=%5", _aRef, !_aIn, _bIn, _cRef, _dOut]] call EEM_fnc_atCheck;

    // AT323 - a code read for the safety copy, with the gate off: the gate stays off and the code is read.
    isNil {
        private _ai323 = missionNamespace getVariable ["EEM_allowInit", false];
        missionNamespace setVariable ["EEM_allowInit", false];
        private _t323 = create3DENEntity ["Trigger", "EmptyDetector", [323] call EEM_fnc_atPos];
        if ((isNil "_t323") || {isNull _t323}) then {
            ["AT323.safetyReadsCode", false, "no trigger", "this build did not create the test trigger"] call EEM_fnc_atCheck;
        } else {
            _t323 set3DENAttribute ["condition", "this && {true} // at323"];
            private _plain = [_t323, 2] call EEM_fnc_hashAny;
            private _code = [_t323, 2, true] call EEM_fnc_hashAny;
            private _gate = missionNamespace getVariable ["EEM_allowInit", true];
            private _hasP = ((str ((_plain select 1) select 6)) find "at323") >= 0;
            private _hasC = ((str ((_code select 1) select 6)) find "at323") >= 0;
            delete3DENEntities [_t323];
            ["AT323.safetyReadsCode", (!_hasP) && {_hasC} && {_gate isEqualTo false}, format ["plainHasCode=%1 codeReadHasCode=%2 gateAfter=%3", _hasP, _hasC, _gate]] call EEM_fnc_atCheck;
        };
        missionNamespace setVariable ["EEM_allowInit", _ai323];
        missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
        call EEM_fnc_connRebase;
    };

    // AT472 - only a refused reload waits for a retry, once, whatever the number of refusals. The
    // waiting note is emptied here, so the thread it started finds nothing to do.
    isNil {
        private _sv472 = [missionNamespace getVariable ["EEM_snapRetry", ""], missionNamespace getVariable ["EEM_sessionId", ""]];
        missionNamespace setVariable ["EEM_snapRetry", ""];
        missionNamespace setVariable ["EEM_sessionId", "at472"];
        private _err = { [createHashMapFromArray [["v", 1], ["kind", "error"], ["code", "rate-limited"], ["detail", _this]]] call EEM_fnc_dispatchMsg; missionNamespace getVariable ["EEM_snapRetry", ""] };
        private _other = "diff.get: wait a few seconds" call _err;
        private _mine = "snapshot.request: wait a few seconds" call _err;
        private _again = ["refused"] call EEM_fnc_requestSnapshot;
        missionNamespace setVariable ["EEM_snapRetry", _sv472 select 0];
        missionNamespace setVariable ["EEM_sessionId", _sv472 select 1];
        ["AT472.reloadAskedAgain", (_other isEqualTo "") && {_mine isEqualTo "at472"} && {_again isEqualTo false}, format ["another request waits for '%1', a reload for '%2', second refusal starts one more %3", _other, _mine, _again]] call EEM_fnc_atCheck;
    };

    // AT470 - the token of a seat goes to the server that gave it, not to one listing the same session
    // id. Unscheduled: nothing may join while the address is moved. The extension's token is put back.
    isNil {
        private _names = ["EEM_resumeToken", "EEM_resumeSid", "EEM_resumeCid", "EEM_clientId", "EEM_sessionId"];
        private _sv470 = _names apply { missionNamespace getVariable [_x, ""] };
        private _svU = [uiNamespace getVariable ["EEM_connUrl", ""], +(uiNamespace getVariable ["EEM_resumeFrom", []]), uiNamespace getVariable ["EEM_intent", createHashMap], uiNamespace getVariable "EEM_creatorTokens"];
        private _tk470 = "at470abcdef0123456789";
        private _carried = { private _j = createHashMap; [_j, "at470"] call EEM_fnc_identityAttach; (_j getOrDefault ["resumeToken", ""]) isEqualTo _tk470 };
        missionNamespace setVariable ["EEM_clientId", "at470-client"];
        missionNamespace setVariable ["EEM_sessionId", "at470"];
        uiNamespace setVariable ["EEM_connUrl", "ws://at470a.test:8090"];
        [createHashMapFromArray [["kind", "session.state"], ["sessionId", "at470"], ["resumeToken", _tk470]]] call EEM_fnc_resumeStore;
        private _a470 = call _carried;
        uiNamespace setVariable ["EEM_connUrl", "ws://at470b.test:8090"];
        private _b470 = call _carried;
        uiNamespace setVariable ["EEM_connUrl", "ws://at470a.test:8090"];
        private _c470 = call _carried;
        ["AT470.resumeTokenServer", _a470 && {!_b470} && {_c470}, format ["its server %1, another server with the same session id %2 (want false), its server again %3", _a470, _b470, _c470]] call EEM_fnc_atCheck;

        // AT471 - the same for the creator token of a launch order, and what counts as one server.
        uiNamespace setVariable ["EEM_creatorTokens", []];
        uiNamespace setVariable ["EEM_intent", [format ["{""role"":""join"",""serverUrl"":""ws://at470a.test:8090"",""sessionId"":""at470"",""creatorToken"":""%1""}", _tk470]] call EEM_fnc_intentParse];
        private _d470 = ["for", "at470"] call EEM_fnc_creatorToken;
        uiNamespace setVariable ["EEM_connUrl", "ws://at470b.test:8090"];
        private _e470 = ["for", "at470"] call EEM_fnc_creatorToken;
        private _same = [["ws://127.0.0.1:8090", "ws://localhost:8091"], ["http://a.test:8090/v1/health", "ws://A.test:8090"], ["ws://127.0.0.1:8090", "ws://a.test:8090"], ["ws://127.0.0.1:8090", "ws://127.0.0.1.a.test:8090"], ["", ""]] apply { _x call EEM_fnc_srvSame };
        ["AT471.creatorTokenServer", (_d470 isEqualTo _tk470) && {_e470 isEqualTo ""} && {_same isEqualTo [true, true, false, false, false]}, format ["its server %1, another server empty %2, same server %3", _d470 isEqualTo _tk470, _e470 isEqualTo "", _same]] call EEM_fnc_atCheck;

        { missionNamespace setVariable [_names select _forEachIndex, _x]; } forEach _sv470;
        uiNamespace setVariable ["EEM_connUrl", _svU select 0];
        uiNamespace setVariable ["EEM_resumeFrom", _svU select 1];
        uiNamespace setVariable ["EEM_intent", _svU select 2];
        uiNamespace setVariable ["EEM_creatorTokens", _svU select 3];
        ["EEM", "resume", [_sv470 select 0]] call EEM_fnc_extCall;
    };
    // AT473-AT477 - the join of a member back through another address waits for the server's proof
    // (fn_joinSend, fn_seatProof), with no network: the question and the address are the ones of the first
    // row of tests/fixtures/seat_proof.json, the check is the extension's own. Unscheduled: the pump must
    // neither end the wait nor join while the state is moved.
    isNil {
        private _names = ["EEM_resumeToken", "EEM_resumeSid", "EEM_resumeCid", "EEM_clientId", "EEM_connected", "EEM_wsConfirmed", "EEM_joinAsk", "EEM_sentRing", "EEM_lastSent", "EEM_seatAsk", "EEM_joinedCode", "EEM_atDrySendAt"];
        private _sv = [];
        { _sv pushBack (missionNamespace getVariable [_x, "at473-none"]); } forEach _names;
        private _svU = [uiNamespace getVariable ["EEM_connUrl", ""], +(uiNamespace getVariable ["EEM_resumeFrom", []])];
        private _tk = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        private _non = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
        private _sn = "ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100";
        private _pr = "d4138cba04e2248a88fba412584fccf9043da9e641e3a94e80c16d1bdb34e8b3";
        missionNamespace setVariable ["EEM_atSeatExt", createHashMapFromArray [["seat.ask", _non + "|ws://192.168.1.20:8090"], ["seat.url", "ws://192.168.1.20:8090"]]];
        // A seat in sess_a from the server at473a; the game is now on at473b and asks to join it.
        private _begin = {
            { missionNamespace setVariable _x; } forEach [["EEM_seatAsk", createHashMap], ["EEM_resumeToken", _tk], ["EEM_resumeSid", "sess_a"], ["EEM_resumeCid", "cli_ann"], ["EEM_clientId", "cli_ann"], ["EEM_connected", true], ["EEM_wsConfirmed", true], ["EEM_sentRing", []], ["EEM_joinedCode", ["sess_a", "AT473C"]], ["EEM_atDrySendAt", diag_tickTime]];
            uiNamespace setVariable ["EEM_resumeFrom", [[_tk, "ws://at473a.test:8090"]]];
            uiNamespace setVariable ["EEM_connUrl", "ws://at473b.test:8090"];
            [createHashMapFromArray [["v", 1], ["kind", "session.join"], ["sessionId", "sess_a"], ["clientId", "cli_ann"], ["password", "at473pw"]], "sess_a"] call EEM_fnc_joinSend
        };
        private _sent = { params ["_what"]; { (_x find _what) >= 0 } count (missionNamespace getVariable ["EEM_sentRing", []]) };
        private _answer = { params ["_proof"]; [createHashMapFromArray [["v", 1], ["kind", "seat.proof"], ["sessionId", "sess_a"], ["clientId", "cli_ann"], ["nonce", _non], ["serverNonce", _sn], ["proof", _proof]]] call EEM_fnc_dispatchMsg; };

        // AT473 - proven: nothing but the question leaves before, then the join with the token, once.
        private _now473 = call _begin;
        private _before = [["seat.prove"] call _sent, ["session.join"] call _sent, ["at473pw"] call _sent, [_tk] call _sent];
        [_pr] call _answer;
        [_pr] call _answer;
        private _after = [["session.join"] call _sent, ["at473pw"] call _sent, [_tk] call _sent];
        private _known = ["ok", _tk] call EEM_fnc_resumeAt;
        uiNamespace setVariable ["EEM_connUrl", "ws://at473a.test:8090"];
        private _still = ["ok", _tk] call EEM_fnc_resumeAt;
        ["AT473.seatProven", (_now473 isEqualTo false) && {_before isEqualTo [1, 0, 0, 0]} && {_after isEqualTo [1, 1, 1]} && {_known} && {_still}, format ["left at once %1, before the proof question/join/password/token %2, after it join/password/token %3, address noted %4, the first one still %5", _now473, _before, _after, _known, _still]] call EEM_fnc_atCheck;

        // AT474 - a wrong proof: the join leaves without the token, and the address is not noted.
        call _begin;
        [(_pr select [1]) + "0"] call _answer;
        private _after474 = [["session.join"] call _sent, ["at473pw"] call _sent, [_tk] call _sent];
        private _known474 = ["ok", _tk] call EEM_fnc_resumeAt;
        ["AT474.seatNotProven", (_after474 isEqualTo [1, 1, 0]) && {!_known474}, format ["join/password/token %1, address noted %2 (want false)", _after474, _known474]] call EEM_fnc_atCheck;

        // AT475 - no answer: still waiting at first, gone after 3 s without the token, and an answer
        // that comes later changes nothing. An older server's refusal ends the wait at once.
        call _begin;
        private _early = [["tick"] call EEM_fnc_seatProof, ["session.join"] call _sent];
        (missionNamespace getVariable ["EEM_seatAsk", createHashMap]) set ["up", diag_tickTime - 4];
        private _late = ["tick"] call EEM_fnc_seatProof;
        [_pr] call _answer;
        private _after475 = [["session.join"] call _sent, [_tk] call _sent];
        call _begin;
        [createHashMapFromArray [["v", 1], ["kind", "error"], ["code", "unknown-kind"], ["reqId", (missionNamespace getVariable ["EEM_seatAsk", createHashMap]) getOrDefault ["req", "?"]]]] call EEM_fnc_dispatchMsg;
        private _old475 = [["session.join"] call _sent, [_tk] call _sent];
        ["AT475.seatNoAnswer", (_early isEqualTo [false, 0]) && {_late} && {_after475 isEqualTo [1, 0]} && {_old475 isEqualTo [1, 0]}, format ["at first ended/join %1, after 3 s ended %2 join/token %3, refused by an older server join/token %4", _early, _late, _after475, _old475]] call EEM_fnc_atCheck;

        // AT476 - the target changed meanwhile: the old join is never sent, whatever comes. Another
        // address, another join (which leaves alone), a disconnect.
        call _begin;
        uiNamespace setVariable ["EEM_connUrl", "ws://at473c.test:8090"];
        [_pr] call _answer;
        private _moved = ["session.join"] call _sent;
        call _begin;
        [createHashMapFromArray [["v", 1], ["kind", "session.join"], ["sessionId", "sess_b"], ["clientId", "cli_ann"]], "sess_b"] call EEM_fnc_joinSend;
        [_pr] call _answer;
        private _second = [["session.join"] call _sent, ["sess_b"] call _sent, ["at473pw"] call _sent, [_tk] call _sent];
        call _begin;
        ["drop", "at476"] call EEM_fnc_seatProof;
        [_pr] call _answer;
        private _gone = ["session.join"] call _sent;
        ["AT476.seatTargetChanged", (_moved == 0) && {_second isEqualTo [1, 1, 0, 0]} && {_gone == 0}, format ["joins sent after another address %1, second join: joins/its own/old password/token %2, after a disconnect %3", _moved, _second, _gone]] call EEM_fnc_atCheck;

        // AT477 - the invite of the new tunnel: a code, no session. The code of the session this game was
        // in asks about its seat; any other code is joined at once, with no token.
        call _begin;
        ["drop", "at477"] call EEM_fnc_seatProof;
        private _byCode = { [createHashMapFromArray [["v", 1], ["kind", "session.join"], ["clientId", "cli_ann"], ["code", _this]], ""] call EEM_fnc_joinSend };
        private _other477 = "AT473X" call _byCode;
        private _mine477 = "at473c" call _byCode;
        [_pr] call _answer;
        private _sent477 = [["session.join"] call _sent, [_tk] call _sent];
        ["AT477.seatByCode", (_other477 isEqualTo true) && {_mine477 isEqualTo false} && {_sent477 isEqualTo [2, 1]}, format ["another code left at once %1, the known one %2 (want false), joins/with the token after the proof %3", _other477, _mine477, _sent477]] call EEM_fnc_atCheck;

        { if (_x isEqualTo "at473-none") then { missionNamespace setVariable [_names select _forEachIndex, nil]; } else { missionNamespace setVariable [_names select _forEachIndex, _x]; }; } forEach _sv;
        missionNamespace setVariable ["EEM_atSeatExt", createHashMap];
        uiNamespace setVariable ["EEM_connUrl", _svU select 0];
        uiNamespace setVariable ["EEM_resumeFrom", _svU select 1];
        ["EEM", "resume", [missionNamespace getVariable ["EEM_resumeToken", ""]]] call EEM_fnc_extCall;
    };
    true
