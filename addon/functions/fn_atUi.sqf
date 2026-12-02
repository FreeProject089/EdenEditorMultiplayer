    // Autotest cases AT141-AT157: the Eden dock contracts of the session page (status line,
    // invite line, labels, state swap, mission prompt) and the language of the interface. Nothing is sent to a server; every
    // variable a case touches is restored. A case that needs the dock on screen is a SKIP.
    private _d = findDisplay 313;
    private _miss = [];
    private _inv = createHashMap;
    private _t = "";
    private _st = [];
    private _c = controlNull;

    // AT141 - every control the new session page addresses exists in display 313.
    if (isNull _d) then {
        ["AT141.dockSessionControls", false, "display 313 is null", "Eden display not open"] call EEM_fnc_atCheck;
    } else {
        {
            if (isNull (_d displayCtrl _x)) then { _miss pushBack _x; };
        } forEach [314010, 314011, 314012, 314013, 314014, 314015, 314016, 314017, 313883, 313884, 313886, 313889];
        ["AT141.dockSessionControls", (count _miss) == 0, format ["missing=%1", _miss]] call EEM_fnc_atCheck;
    };

    // AT142 - the pasted invite line gives the address(es) and the code; a bare code is a code;
    // chatter is nothing.
    _inv = ["parse", "EEM invite: server ws://192.168.1.5:8090 ws://10.0.0.7:8090 code K7P2QX - terrain Altis."] call EEM_fnc_dockInvite;
    private _okA = ((_inv getOrDefault ["urls", []]) isEqualTo ["ws://192.168.1.5:8090", "ws://10.0.0.7:8090"]) && {(_inv getOrDefault ["code", ""]) == "K7P2QX"};
    _inv = ["parse", "ab12cd"] call EEM_fnc_dockInvite;
    private _okB = ((_inv getOrDefault ["code", ""]) == "ab12cd") && {(count (_inv getOrDefault ["urls", []])) == 0};
    _inv = ["parse", "hello there friend"] call EEM_fnc_dockInvite;
    private _okC = ((_inv getOrDefault ["code", ""]) == "") && {(_inv getOrDefault ["sid", ""]) == ""};
    ["AT142.inviteParse", _okA && _okB && _okC, format ["line=%1 bare=%2 chatter=%3", _okA, _okB, _okC]] call EEM_fnc_atCheck;

    // AT143 - the real invite line (with its own "> Session >" help text) parses back: a host invite
    // gives the code and no session id, a member invite gives the session id.
    private _saveShare = missionNamespace getVariable ["EEM_shareUrl", ""];
    missionNamespace setVariable ["EEM_shareUrl", "ws://203.0.113.9:8090"];
    _t = ["build", "ZZ9TOP", "s_at143"] call EEM_fnc_dockInvite;
    _inv = ["parse", _t] call EEM_fnc_dockInvite;
    private _t2 = ["build", "", "s_at143"] call EEM_fnc_dockInvite;
    private _inv2 = ["parse", _t2] call EEM_fnc_dockInvite;
    missionNamespace setVariable ["EEM_shareUrl", _saveShare];
    private _okH = ((_inv getOrDefault ["code", ""]) == "ZZ9TOP") && {(_inv getOrDefault ["sid", "?"]) == ""} && {"ws://203.0.113.9:8090" in (_inv getOrDefault ["urls", []])};
    private _okM = ((_inv2 getOrDefault ["sid", ""]) == "s_at143") && {(_inv2 getOrDefault ["code", "?"]) == ""};
    ["AT143.inviteRoundTrip", _okH && _okM, format ["host=%1 member=%2 text=%3", _inv, _inv2, _t]] call EEM_fnc_atCheck;

    // AT144 - the status line is never empty and names a known state.
    _st = [] call EEM_fnc_dockStatus;
    ["AT144.statusLine", ((count _st) == 3) && {(_st select 0) != ""} && {(_st select 2) in ["busy", "off", "down", "connected", "session", "world"]}, format ["%1", _st]] call EEM_fnc_atCheck;

    // AT144b - in a session, the status line names the title, or "Untitled session", never the
    // raw id (the 10:28 run showed "In sess_at65"). Every variable is put back in the same frame.
    private _st144 = [];
    private _st144b = [];
    isNil {
        private _sv144 = [];
        { _sv144 pushBack [_x, missionNamespace getVariable _x]; } forEach ["EEM_connected", "EEM_wsUp", "EEM_sessionId", "EEM_sessionTitle", "EEM_worldRefusal", "EEM_worldWarn", "EEM_detached"];
        private _fl144 = uiNamespace getVariable ["EEM_dockFlow", ""];
        uiNamespace setVariable ["EEM_dockFlow", ""];
        missionNamespace setVariable ["EEM_connected", true];
        missionNamespace setVariable ["EEM_wsUp", true];
        missionNamespace setVariable ["EEM_worldRefusal", createHashMap];
        missionNamespace setVariable ["EEM_worldWarn", createHashMap];
        missionNamespace setVariable ["EEM_detached", false];
        missionNamespace setVariable ["EEM_sessionId", "sess_at144"];
        missionNamespace setVariable ["EEM_sessionTitle", ""];
        _st144 = [] call EEM_fnc_dockStatus;
        missionNamespace setVariable ["EEM_sessionTitle", "Op AT144"];
        _st144b = [] call EEM_fnc_dockStatus;
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _sv144;
        uiNamespace setVariable ["EEM_dockFlow", _fl144];
    };
    private _l144 = "";
    private _l144b = "";
    if ((count _st144) == 3) then { _l144 = _st144 select 0; };
    if ((count _st144b) == 3) then { _l144b = _st144b select 0; };
    private _u144 = ["dock.st.untitled"] call EEM_fnc_tr;
    private _ok144 = ((_l144 find "sess_at144") < 0) && {(_l144 find _u144) >= 0} && {(_l144b find "Op AT144") >= 0} && {(_l144b find "sess_at144") < 0};
    ["AT144b.statusTitleNotId", _ok144, format ["untitled=%1 | titled=%2", _l144, _l144b]] call EEM_fnc_atCheck;

    // AT170 - the Hosting block: pure decisions of fn_hostingState "view" on made-up states (no
    // extension call, nothing written). a) a build without hosting.* hides the controls and says so;
    // b) the app owns the server: Stop is disabled with the reason; c) LAN running: Stop server,
    // the tunnel button off-mode; d) tunnel failed: the error sentence with its fix (install from
    // the app); e) shared mode hides server and tunnel; f) the error sentences carry their fix.
    private _hv = ["view", createHashMap, "lan"] call EEM_fnc_hostingState;
    private _na = ["dock.hs.na"] call EEM_fnc_tr;
    private _okA170 = ((_hv getOrDefault ["hx", true]) isEqualTo false) && {((_hv getOrDefault ["line", ""]) find _na) >= 0} && {((_hv getOrDefault ["srvEnable", true]) isEqualTo false)};
    ["AT170a.hostingNotAvailable", _okA170, format ["%1", _hv]] call EEM_fnc_atCheck;
    _hv = ["view", createHashMapFromArray [["avail", true], ["owner", "app"], ["srv", "running"], ["port", 8091], ["invite", ["ws://192.168.1.5:8091"]]], "lan"] call EEM_fnc_hostingState;
    private _okB170 = ((_hv getOrDefault ["srvEnable", true]) isEqualTo false) && {((_hv getOrDefault ["why", ""]) != "")} && {((_hv getOrDefault ["line", ""]) find "8091") >= 0} && {((_hv getOrDefault ["line", ""]) find "ws://192.168.1.5:8091") >= 0};
    ["AT170b.hostingAppOwnsServer", _okB170, format ["%1", _hv]] call EEM_fnc_atCheck;
    _hv = ["view", createHashMapFromArray [["avail", true], ["owner", "game"], ["srv", "running"], ["port", 8090], ["tun", "stopped"]], "lan"] call EEM_fnc_hostingState;
    private _okC170 = ((_hv getOrDefault ["srvEnable", false]) isEqualTo true) && {((_hv getOrDefault ["srvLabel", ""]) isEqualTo (["dock.hs.btn.srvStop"] call EEM_fnc_tr))} && {((_hv getOrDefault ["hmTunnel", true]) isEqualTo false)} && {((_hv getOrDefault ["hx", false]) isEqualTo true)};
    ["AT170c.hostingLanRunning", _okC170, format ["%1", _hv]] call EEM_fnc_atCheck;
    _hv = ["view", createHashMapFromArray [["avail", true], ["owner", "game"], ["srv", "running"], ["port", 8090], ["tun", "failed"], ["terr", "not-installed"]], "tunnel"] call EEM_fnc_hostingState;
    private _fixD = ["dock.hs.err.notInstalled", 8090] call EEM_fnc_tr;
    private _okD170 = ((_hv getOrDefault ["line", ""]) find _fixD) >= 0 && {((_hv getOrDefault ["hmTunnel", false]) isEqualTo true)} && {((_hv getOrDefault ["tunLabel", ""]) isEqualTo (["dock.hs.btn.tunStart"] call EEM_fnc_tr))} && {((_hv getOrDefault ["tunEnable", false]) isEqualTo true)};
    ["AT170d.hostingTunnelNotInstalled", _okD170, format ["%1", _hv]] call EEM_fnc_atCheck;
    _hv = ["view", createHashMapFromArray [["avail", true], ["shared", "wss://eem.example.org"]], "shared"] call EEM_fnc_hostingState;
    private _okE170 = ((_hv getOrDefault ["hmShared", false]) isEqualTo true) && {((_hv getOrDefault ["line", ""]) find "wss://eem.example.org") >= 0};
    ["AT170e.hostingShared", _okE170, format ["%1", _hv]] call EEM_fnc_atCheck;
    // g) a build WITH hosting and nothing started ("{}"): Start server enabled, no "not available".
    _hv = ["view", createHashMapFromArray [["avail", true]], "lan"] call EEM_fnc_hostingState;
    private _okG170 = ((_hv getOrDefault ["srvEnable", false]) isEqualTo true) && {((_hv getOrDefault ["line", ""]) find _na) < 0} && {((_hv getOrDefault ["srvLabel", ""]) isEqualTo (["dock.hs.btn.srvStart"] call EEM_fnc_tr))} && {((_hv getOrDefault ["tunEnable", true]) isEqualTo false)};
    ["AT170g.hostingAvailableStopped", _okG170, format ["%1", _hv]] call EEM_fnc_atCheck;
    private _eNi = ["err", "not-installed", "tunnel", 8095] call EEM_fnc_hostingState;
    private _eSp = ["err", "spawn-5", "server", 8090] call EEM_fnc_hostingState;
    private _eOw = ["err", "not-owner", "server", 8090] call EEM_fnc_hostingState;
    private _eOg = ["err", "not-owner-game", "server", 8090] call EEM_fnc_hostingState;
    private _eEx = ["err", "exited", "tunnel", 8095] call EEM_fnc_hostingState;
    private _eTo = ["err", "timeout", "tunnel", 8095] call EEM_fnc_hostingState;
    private _eGen = ["err", "dock.hs.err.other", "server", 8090] call EEM_fnc_hostingState;
    private _okF170 = ((_eNi find "8095") >= 0) && {(_eSp find "5") >= 0} && {_eOw isEqualTo (["dock.hs.byApp", ["dock.hs.w.server"] call EEM_fnc_tr] call EEM_fnc_tr)};
    // Each failure code has its own sentence: none of them is the generic fallback.
    _okF170 = _okF170 && {_eOg isEqualTo (["dock.hs.byGame"] call EEM_fnc_tr)} && {_eEx isEqualTo (["dock.hs.err.exited", ["dock.hs.w.tunnel"] call EEM_fnc_tr, 8095] call EEM_fnc_tr)} && {_eTo isEqualTo (["dock.hs.err.timeout", 8095] call EEM_fnc_tr)} && {!(_eEx isEqualTo _eGen)} && {!(_eTo isEqualTo _eGen)};
    ["AT170f.hostingErrorSentences", _okF170, format ["notInstalled=%1 | spawn=%2 | notOwner=%3 | notOwnerGame=%4 | exited=%5 | timeout=%6", _eNi, _eSp, _eOw, _eOg, _eEx, _eTo]] call EEM_fnc_atCheck;

    // AT145 - "Keep session's" clears the mission-changed prompt (no sync hook needed).
    if (!isNil "EEM_fnc_missionKeep") then {
        ["AT145.missionKeepClears", false, "EEM_fnc_missionKeep exists, its effect belongs to the sync tests", "sync hook installed"] call EEM_fnc_atCheck;
    } else {
        private _saveMc = missionNamespace getVariable ["EEM_missionChanged", ""];
        missionNamespace setVariable ["EEM_missionChanged", "load"];
        ["keep"] call EEM_fnc_dockMissionShare;
        private _after = missionNamespace getVariable ["EEM_missionChanged", "?"];
        missionNamespace setVariable ["EEM_missionChanged", _saveMc];
        ["AT145.missionKeepClears", _after isEqualTo "", format ["after=%1", _after]] call EEM_fnc_atCheck;
    };

    // AT146 - the generated label table puts the text of the current language on the tabs.
    _c = [313865] call EEM_fnc_dockCtrl;
    if (isNull _c) then {
        ["AT146.uiLabels", false, "tab 313865 is null", "dock not created"] call EEM_fnc_atCheck;
    } else {
        private _n146 = [findDisplay 313] call EEM_fnc_uiLabels;
        _t = ["eden.EEM_Tab0"] call EEM_fnc_tr;
        ["AT146.uiLabels", ((ctrlText _c) == _t) && {_n146 >= 100}, format ["text=%1 want=%2 set=%3", ctrlText _c, _t, _n146]] call EEM_fnc_atCheck;
    };

    // AT147 - out of a session the host button shows and the invite button does not; in a
    // session the other way round (fn_dockRefresh repaints only while the dock is visible).
    private _g = [313850] call EEM_fnc_dockCtrl;
    if ((isNull _g) || {!(ctrlShown _g)}) then {
        ["AT147.sessionPageSwap", false, "dock hidden or missing", "dock not visible"] call EEM_fnc_atCheck;
    } else {
        [] call EEM_fnc_dockRefresh;
        private _inS = ((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true) && {(call EEM_fnc_actSid) != ""};
        private _hostShown = ctrlShown ([313883] call EEM_fnc_dockCtrl);
        private _invShown = ctrlShown ([313886] call EEM_fnc_dockCtrl);
        ["AT147.sessionPageSwap", (_hostShown isEqualTo (!_inS)) && {_invShown isEqualTo _inS}, format ["inSession=%1 host=%2 invite=%3", _inS, _hostShown, _invShown]] call EEM_fnc_atCheck;
    };

    // ---- language of the EEM interface (AT148-AT152). The profile preference and EEM_lang are
    // restored at the end; no launch intent is read or written.
    private _p0 = profileNamespace getVariable "EEM_langPref";
    private _l0 = missionNamespace getVariable ["EEM_lang", "en"];

    // AT148 - resolver precedence: intent > preference > game language > English; unknown codes
    // count as no opinion.
    private _pk = [
        [["fr", "en", "English"], ["fr", "intent"]],
        [["", "fr", "English"], ["fr", "preference"]],
        [["", "auto", "French"], ["fr", "game"]],
        [["", "auto", "Klingon"], ["en", "fallback"]],
        [["xx", "auto", "French"], ["fr", "game"]],
        [["", "xx", "English"], ["en", "game"]]
    ];
    private _bad148 = [];
    {
        _st = (_x select 0) call EEM_fnc_langPick;
        if (!(_st isEqualTo (_x select 1))) then { _bad148 pushBack [_x select 0, _st]; };
    } forEach _pk;
    ["AT148.langPrecedence", (count _bad148) == 0, format ["wrong=%1", _bad148]] call EEM_fnc_atCheck;

    // AT149 - switching the language at run time changes a known label (the People tab) at once.
    _c = [313866] call EEM_fnc_dockCtrl;
    if (isNull _c) then {
        ["AT149.langSwitchLabel", false, "tab 313866 is null", "dock not created"] call EEM_fnc_atCheck;
    } else {
        ["fr"] call EEM_fnc_langSet;
        private _fr149 = ctrlText _c;
        ["en"] call EEM_fnc_langSet;
        private _en149 = ctrlText _c;
        ["AT149.langSwitchLabel", (_fr149 == "Membres") && {_en149 == "People"}, format ["fr=%1 en=%2", _fr149, _en149]] call EEM_fnc_atCheck;
    };

    // AT150 - plurals follow the language: 0 and 1 are singular in French, only 1 in English.
    missionNamespace setVariable ["EEM_lang", "fr"];
    private _pl = [["dock.people", 0, 0] call EEM_fnc_trPlural, ["dock.people", 2, 2] call EEM_fnc_trPlural];
    missionNamespace setVariable ["EEM_lang", "en"];
    _pl append [["dock.people", 0, 0] call EEM_fnc_trPlural, ["dock.people", 1, 1] call EEM_fnc_trPlural];
    missionNamespace setVariable ["EEM_lang", _l0];
    ["AT150.plural", _pl isEqualTo ["0 membre", "2 membres", "0 members", "1 member"], format ["%1", _pl]] call EEM_fnc_atCheck;

    // AT151 - the preference persists in profileNamespace and wins over the game language.
    ["fr"] call EEM_fnc_langSet;
    private _stored = profileNamespace getVariable ["EEM_langPref", ""];
    private _again = [] call EEM_fnc_langResolve;
    ["AT151.langPersist", (_stored isEqualTo "fr") && {_again isEqualTo "fr"}, format ["stored=%1 resolved=%2", _stored, _again]] call EEM_fnc_atCheck;

    // AT152 - the EEM menu entries are re-labelled through the menu strip (position, no separator).
    if (isNull _d) then {
        ["AT152.menuLabels", false, "display 313 is null", "Eden display not open"] call EEM_fnc_atCheck;
    } else {
        private _n152 = [_d] call EEM_fnc_uiMenuLabels;
        private _want152 = count (["menu"] call EEM_fnc_uiStrings);
        ["AT152.menuLabels", _n152 == _want152, format ["set=%1 of %2", _n152, _want152]] call EEM_fnc_atCheck;
    };

    // Restore the preference as it was (unset stays unset), then the language and every label.
    profileNamespace setVariable ["EEM_langPref", _p0];
    saveProfileNamespace;
    [] call EEM_fnc_langResolve;
    [] call EEM_fnc_langApply;
    diag_log text format ["[EEM] atUi: language restored, preference=%1 EEM_lang=%2", profileNamespace getVariable ["EEM_langPref", "auto"], missionNamespace getVariable ["EEM_lang", "en"]];

    // ---- pure layout and routing maths (AT153-AT157): made-up inputs, nothing on screen changes.
    // AT153 - edge placement: left sits right of Eden's left panel, right sits left of its right
    // panel, the height runs from the toolbar's bottom to the status bar's top (or Play's top when
    // the dock's column crosses it), folded is the rail.
    // Units of 1 (gx = gy = 1) on a 300 x 200 screen; Eden's grid: toolbar 12 high, panels 60 wide.
    private _sa = [0, 0, 300, 200];
    private _tb = [0, 5, 300, 7];
    private _pl = [0, 12, 60, 179];
    private _pr = [240, 12, 60, 178];
    private _sb = [0, 196, 240, 4];
    private _eL = ["left", false, _sa, _tb, _pl, [], _pr, [], _sb, 1, 1] call EEM_fnc_dockEdge;
    private _eR = ["right", false, _sa, _tb, _pl, [], _pr, [294, 12, 6, 6], _sb, 1, 1] call EEM_fnc_dockEdge;
    private _eF = ["right", true, _sa, _tb, _pl, [], _pr, [], _sb, 1, 1] call EEM_fnc_dockEdge;
    private _eN = ["left", false, _sa, _tb, [], [0, 12, 6, 6], _pr, [], _sb, 1, 1] call EEM_fnc_dockEdge;
    private _eW = ["right", false, [-60, 0, 420, 200], [-60, 5, 420, 7], [-60, 12, 60, 179], [], [300, 12, 60, 178], [], [-60, 196, 360, 4], 1, 1] call EEM_fnc_dockEdge;
    // Right panel folded: the dock moves to the fold tab and stops above Eden's Play button.
    private _eP = ["right", false, _sa, _tb, _pl, [], [], [294, 12, 6, 6], _sb, 1, 1, [240, 190, 60, 10]] call EEM_fnc_dockEdge;
    private _ok153 = (_eP isEqualTo [234, 12, 60, 178]) && {_eL isEqualTo [60, 12, 60, 184]} && {_eR isEqualTo [180, 12, 60, 184]} && {_eF isEqualTo [233, 12, 7, 18]} && {_eN isEqualTo [6, 12, 60, 184]} && {_eW isEqualTo [240, 12, 60, 184]};
    ["AT153.dockEdge", _ok153, format ["left=%1 right=%2 folded=%3 leftPanelFolded=%4 wide=%5 abovePlay=%6", _eL, _eR, _eF, _eN, _eW, _eP]] call EEM_fnc_atCheck;

    // AT154 - port choice for Connect: a loopback address also tries the server this game runs and
    // both local defaults (8090 game, 8091 EEM app); a remote address is tried alone.
    private _u1 = ["ws://127.0.0.1:8090", "ws://127.0.0.1:8092"] call EEM_fnc_dockUrlCandidates;
    private _u2 = ["ws://example.org:9000", "ws://127.0.0.1:8092"] call EEM_fnc_dockUrlCandidates;
    private _u3 = ["", ""] call EEM_fnc_dockUrlCandidates;
    private _ok154 = (_u1 isEqualTo ["ws://127.0.0.1:8090", "ws://127.0.0.1:8092", "ws://127.0.0.1:8091"]) && {_u2 isEqualTo ["ws://example.org:9000"]} && {_u3 isEqualTo ["ws://127.0.0.1:8090", "ws://127.0.0.1:8091"]};
    ["AT154.portCandidates", _ok154, format ["loop=%1 remote=%2 empty=%3", _u1, _u2, _u3]] call EEM_fnc_atCheck;

    // AT155 - the start-at-Eden decision: no terrain named = the person chooses; a named terrain
    // goes straight to it; autoEden off opens nothing.
    private _r155 = [
        [createHashMapFromArray [["autoEden", true], ["world", ""]]] call EEM_fnc_edenStartRoute,
        [createHashMapFromArray [["autoEden", true], ["world", "Stratis"]]] call EEM_fnc_edenStartRoute,
        [createHashMapFromArray [["autoEden", false], ["world", "Stratis"]]] call EEM_fnc_edenStartRoute,
        [createHashMapFromArray [["autoEden", true]]] call EEM_fnc_edenStartRoute
    ];
    ["AT155.edenStartRoute", _r155 isEqualTo ["choose", "terrain", "none", "choose"], format ["%1", _r155]] call EEM_fnc_atCheck;

    // AT156 - main-menu placement: the EEM group moves under a game control it would cover and
    // reports a failure instead of going off screen.
    private _m1 = [1, 1, 10, 4, [[0, 0, 5, 3]], 50, 1] call EEM_fnc_mainPlace;
    private _m2 = [1, 1, 10, 4, [[20, 0, 5, 3]], 50, 1] call EEM_fnc_mainPlace;
    private _m3 = [1, 1, 10, 4, [[0, 0, 50, 48]], 50, 1] call EEM_fnc_mainPlace;
    ["AT156.mainPlace", (_m1 isEqualTo [1, 4, true]) && {_m2 isEqualTo [1, 1, true]} && {_m3 isEqualTo [1, 1, false]}, format ["under=%1 clear=%2 full=%3", _m1, _m2, _m3]] call EEM_fnc_atCheck;

    // AT157 - the dock on screen sits flush to its edge, below the toolbar and above the status
    // bar of display 313 (the real controls, measured now).
    private _g157 = [313850] call EEM_fnc_dockCtrl;
    if ((isNull _d) || {isNull _g157} || {!(ctrlShown _g157)} || {(missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true}) then {
        ["AT157.dockOnEdge", false, "dock not on screen", "dock hidden, folded or Eden not open"] call EEM_fnc_atCheck;
    } else {
        [] call EEM_fnc_dockLayout;
        private _p157 = ctrlPosition _g157;
        private _tbc = _d displayCtrl 1000;
        private _sbc = _d displayCtrl 1050;
        private _top157 = safezoneY;
        private _bot157 = safezoneY + safezoneH;
        if (!isNull _tbc) then { _top157 = ((ctrlPosition _tbc) select 1) + ((ctrlPosition _tbc) select 3); };
        if (!isNull _sbc) then { _bot157 = (ctrlPosition _sbc) select 1; };
        private _eps = pixelH * 2;
        private _ok157 = ((abs ((_p157 select 1) - _top157)) < _eps) && {((_p157 select 1) + (_p157 select 3)) <= (_bot157 + _eps)} && {((_p157 select 3) > ((_bot157 - _top157) * 0.9)) || {((_bot157 - _top157) < (40 * pixelH * pixelGrid * 0.5))}};
        ["AT157.dockOnEdge", _ok157, format ["dock=%1 top=%2 bottom=%3 side=%4", _p157, _top157, _bot157, missionNamespace getVariable ["EEM_dockSide", "left"]]] call EEM_fnc_atCheck;
    };
    true
