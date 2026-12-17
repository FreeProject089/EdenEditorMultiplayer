    // Autotest cases AT320-AT323: the client-side security checks of 0.7.0.
    //   AT320 scripts a session shares run here only with this PC's consent (fn_codeConsent)
    //   AT321 the extension refuses hosting and app commands while a preview runs (preview.state)
    //   AT322 fragment reassembly caps by the kind of the message, refused early (fn_fragFeed)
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
    true
