    // Autotest cases AT142-AT158, AT170 and AT190-AT199: the Eden dock contracts of the session
    // page (status line, invite line, labels, state swap, mission prompt), the Hosting block, the
    // language of the interface, the dock's layout maths, first-start setup, one view at a
    // time with no flicker, and the rebindable keyboard shortcuts. Nothing is sent to a server; every variable a case touches is
    // restored. A case that needs the dock on screen is a SKIP when it is not there.
    // Called scheduled from fn_atCoverage: AT192b waits for real frames.
    private _d = findDisplay 313;
    private _inv = createHashMap;
    private _t = "";
    private _st = [];
    private _c = controlNull;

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
    private _eRes = ["err", "spawn-1450", "server", 8090] call EEM_fnc_hostingState;
    _okF170 = _okF170 && {_eRes isEqualTo (["dock.hs.err.spawnRes", ["dock.hs.w.server"] call EEM_fnc_tr, "1450"] call EEM_fnc_tr)} && {(_eRes find "1450") >= 0} && {(_eRes find "BattlEye") >= 0} && {!(_eSp isEqualTo _eRes)};
    ["AT170f.hostingErrorSentences", _okF170, format ["notInstalled=%1 | spawn=%2 | notOwner=%3 | notOwnerGame=%4 | exited=%5 | timeout=%6", _eNi, _eSp, _eOw, _eOg, _eEx, _eTo]] call EEM_fnc_atCheck;

    // AT145 - the dock's "Keep session's" answer, out of a session: the prompt is cleared, the
    // replace hold lifted and the held inbox dropped (fn_missionKeep), and nothing is requested.
    // In one frame, so the pump cannot drain the inbox in between; every variable is put back.
    private _r145 = [];
    isNil {
        private _sv145 = [];
        { _sv145 pushBack [_x, missionNamespace getVariable _x]; } forEach ["EEM_joined", "EEM_missionChanged", "EEM_replaceWait", "EEM_inbox"];
        missionNamespace setVariable ["EEM_joined", false];
        missionNamespace setVariable ["EEM_missionChanged", "load"];
        missionNamespace setVariable ["EEM_replaceWait", diag_tickTime];
        missionNamespace setVariable ["EEM_inbox", [createHashMapFromArray [["type", "at145"]]]];
        private _ok145 = ["keep"] call EEM_fnc_dockMissionShare;
        _r145 = [_ok145, missionNamespace getVariable ["EEM_missionChanged", "?"], missionNamespace getVariable ["EEM_replaceWait", 0], count (missionNamespace getVariable ["EEM_inbox", [0]])];
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _sv145;
    };
    ["AT145.missionKeepClears", _r145 isEqualTo [true, "", -1, 0], format ["handled / prompt / replaceWait / inbox = %1", _r145]] call EEM_fnc_atCheck;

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
        uiNamespace setVariable ["EEM_dockCardUser", createHashMap];
        [0] call EEM_fnc_dockTab;
        private _inS = ((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true) && {(call EEM_fnc_actSid) != ""};
        private _hostShown = ctrlShown ([313883] call EEM_fnc_dockCtrl);
        private _invShown = ctrlShown ([313886] call EEM_fnc_dockCtrl);
        ["AT147.sessionPageSwap", (_hostShown isEqualTo (!_inS)) && {_invShown isEqualTo _inS}, format ["inSession=%1 host=%2 invite=%3", _inS, _hostShown, _invShown]] call EEM_fnc_atCheck;
    };

    // AT148-AT152: the language of the EEM interface. The profile preference and EEM_lang are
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

    // AT153-AT156 and AT158: pure layout and routing maths on made-up inputs; nothing on screen
    // changes. AT157 then measures the real dock.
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

    // AT158 - panel width: a 13th argument sets the unfolded width, capped at half the free width
    // between Eden's panels (never under 60); folded stays the rail.
    private _w1 = ["left", false, _sa, _tb, _pl, [], _pr, [], _sb, 1, 1, [], 84] call EEM_fnc_dockEdge;
    private _w2 = ["left", false, _sa, _tb, _pl, [], _pr, [], _sb, 1, 1, [], 200] call EEM_fnc_dockEdge;
    private _w3 = ["left", true, _sa, _tb, _pl, [], _pr, [], _sb, 1, 1, [], 84] call EEM_fnc_dockEdge;
    private _ok158 = ((_w1 select 2) == 84) && {(_w2 select 2) == 90} && {(_w3 select 2) == 7};
    ["AT158.dockWidth", _ok158, format ["normal=%1 tooWide=%2 folded=%3", _w1, _w2, _w3]] call EEM_fnc_atCheck;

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
    // AT190 - first-start setup: due only without a stored version and when no join or test is
    // under way (a); the choices land in the profile (b). The profile is put back afterwards.
    private _a190 = ([0, false] call EEM_fnc_setupNeeded) && {!([1, false] call EEM_fnc_setupNeeded)} && {!([0, true] call EEM_fnc_setupNeeded)};
    ["AT190a.setupShownOnce", _a190, format ["v0=%1 v1=%2 busy=%3", [0, false] call EEM_fnc_setupNeeded, [1, false] call EEM_fnc_setupNeeded, [0, true] call EEM_fnc_setupNeeded]] call EEM_fnc_atCheck;
    private _k190 = ["EEM_dockSide", "EEM_dockWidth", "EEM_codeDefaultPrivate", "EEM_codeDefaultPublic", "EEM_setupVersion", "EEM_langPref", "EEM_displayName", "EEM_localCopyMin"];
    private _old190 = _k190 apply { profileNamespace getVariable _x };
    private _in190 = createHashMapFromArray [["lang", "fr"], ["name", "AT190"], ["side", "right"], ["width", "wide"], ["copy", 10], ["codePriv", "off"], ["codePub", "on"]];
    private _r190 = [_in190, true] call EEM_fnc_setupApply;
    private _got190 = _k190 apply { profileNamespace getVariable [_x, "-"] };
    private _b190 = (_r190 isEqualTo true) && {_got190 isEqualTo ["right", "wide", "off", "on", 1, "fr", "AT190", 10]};
    { profileNamespace setVariable [_x, _old190 select _forEachIndex]; } forEach _k190;
    ["AT190b.setupChoicesPersisted", _b190, str _got190] call EEM_fnc_atCheck;

    // AT191 - one dock view at a time. Tabs, sub-views (mod compatibility, not shared, problem
    // report), fold / unfold, layouts and refreshes in a burst with no wait, as fast clicks give;
    // then no control of another view may be visible (a view's controls: "rows" of fn_dockGeom; a
    // control is visible when it and its page group are shown).
    private _g191 = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g191) then {
        ["AT191.dockOneView", false, "no dock", "Eden display not open"] call EEM_fnc_atCheck;
    } else {
        private _pg191 = ["pages"] call EEM_fnc_dockGeom;
        private _tab191 = missionNamespace getVariable ["EEM_dockTab", 0];
        private _fold191 = (missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true;
        if (!(ctrlShown _g191)) then { [true] call EEM_fnc_dockShow; };
        if (_fold191) then { ["collapse"] call EEM_fnc_dockAct; };
        for "_r" from 1 to 10 do {
            {
                [_x] call EEM_fnc_dockTab;
                if ((_x mod 3) == 0) then { [] call EEM_fnc_dockLayout; };
                if ((_x mod 2) == 0) then { [] call EEM_fnc_dockRefresh; };
            } forEach [7, 0, 5, 3, 6, 1, 4, 2];
            ["collapse"] call EEM_fnc_dockAct;
            ["collapse"] call EEM_fnc_dockAct;
        };
        // A real sequence: the problem report, then Session, then an unfold re-laying the dock out.
        ["reportView"] call EEM_fnc_dockAct;
        ["tab0"] call EEM_fnc_dockAct;
        ["collapse"] call EEM_fnc_dockAct;
        ["collapse"] call EEM_fnc_dockAct;
        [] call EEM_fnc_dockRefresh;
        private _want191 = _pg191 select 0;
        private _bad191 = [];
        private _p191 = 0;
        private _pc191 = controlNull;
        private _on191 = false;
        private _cc191 = controlNull;
        {
            _p191 = _x;
            _pc191 = [_p191] call EEM_fnc_dockCtrl;
            _on191 = (!isNull _pc191) && {ctrlShown _pc191};
            if (!(_on191 isEqualTo (_p191 == _want191))) then { _bad191 pushBack format ["page %1 shown=%2", _p191, _on191]; };
            if (_on191 && {_p191 != _want191}) then {
                {
                    {
                        _cc191 = [_x] call EEM_fnc_dockCtrl;
                        if ((!isNull _cc191) && {ctrlShown _cc191}) then { _bad191 pushBack _x; };
                    } forEach (_x select 1);
                } forEach (["rows", _p191] call EEM_fnc_dockGeom);
            };
        } forEach _pg191;
        ["AT191.dockOneView", (count _bad191) == 0, format ["%1 views, visible outside the Session view: %2", count _pg191, _bad191]] call EEM_fnc_atCheck;
        [_tab191] call EEM_fnc_dockTab;
        if (_fold191) then { ["collapse"] call EEM_fnc_dockAct; };
    };

    // AT192 - no flicker. (a) In each connection state (down, connecting with the socket dropping
    // and coming back on every tick as a retry does, connected out of a session, in a session as
    // host, as guest), on two pages, refresh and layout ticks leave the same dock controls shown on
    // every tick, and after the first tick a refresh changes no control at all. Unscheduled
    // (isNil), so the frame pump cannot change the state between ticks. (b) A scheduled caller
    // refreshing in a loop while every frame records which dock controls are shown: within an
    // unchanged state, no control may change between two frames (a refresh that shows a control
    // and hides it again is seen here when the engine suspends it in between).
    private _g192 = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g192) then {
        ["AT192a.dockStableVisibility", false, "no dock", "Eden display not open"] call EEM_fnc_atCheck;
        ["AT192b.dockNoFlickerScheduled", false, "no dock", "Eden display not open"] call EEM_fnc_atCheck;
    } else {
        private _mv192 = ["EEM_connected", "EEM_sessionId", "EEM_menuSession", "EEM_joinCodeSid", "EEM_myRole"];
        private _uv192 = ["EEM_dockFlow", "EEM_dockFlowAt", "EEM_dockOnShown", "EEM_reportState"];
        private _mOld192 = _mv192 apply { missionNamespace getVariable _x };
        private _uOld192 = _uv192 apply { uiNamespace getVariable _x };
        private _tab192 = missionNamespace getVariable ["EEM_dockTab", 0];
        private _fold192 = (missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true;
        if (!(ctrlShown _g192)) then { [true] call EEM_fnc_dockShow; };
        if (_fold192) then { ["collapse"] call EEM_fnc_dockAct; };
        // [name, connected, sid, joinCodeSid, role, flow, report state, pages]; the last four are the
        // problem report view (page 7) idle, creating, done and failed.
        private _r0 = ["", "", ""];
        private _states192 = [
            ["down", false, "", "", "", "", _r0, [0, 2]],
            ["connecting", false, "", "", "", "at192 connecting", _r0, [0, 2]],
            ["connected", true, "", "", "", "", _r0, [0, 2]],
            ["host", true, "at192", "at192", "host", "", _r0, [0, 2]],
            ["guest", true, "at192", "", "editor", "", _r0, [0, 2]],
            ["report idle", false, "", "", "", "", _r0, [7]],
            ["report busy", false, "", "", "", "", ["busy", "", (["dock.rep.busy"] call EEM_fnc_tr)], [7]],
            ["report done", false, "", "", "", "", ["done", "C:\at192\eem-report.zip", (["dock.rep.done", "C:\at192\eem-report.zip"] call EEM_fnc_tr)], [7]],
            ["report error", false, "", "", "", "", ["error", "", (["dock.rep.failed", "at192"] call EEM_fnc_tr)], [7]]
        ];
        private _bad192 = [];
        private _ticks192 = 0;
        isNil {
            private _d = findDisplay 313;
            private _snap = {
                private _s = [];
                { if (((ctrlIDC _x) >= 313850) && {(ctrlIDC _x) < 314300} && {ctrlShown _x}) then { _s pushBack (ctrlIDC _x); }; } forEach (allControls _d);
                _s
            };
            private _first = [];
            private _now = [];
            private _chg = 0;
            {
                private _st = _x;
                {
                    private _page = _x;
                    missionNamespace setVariable ["EEM_connected", _st select 1];
                    missionNamespace setVariable ["EEM_sessionId", _st select 2];
                    missionNamespace setVariable ["EEM_menuSession", ""];
                    missionNamespace setVariable ["EEM_joinCodeSid", _st select 3];
                    missionNamespace setVariable ["EEM_myRole", _st select 4];
                    uiNamespace setVariable ["EEM_dockFlow", ""];
                    uiNamespace setVariable ["EEM_reportState", _st select 6];
                    // the connection state shown is taken before the flow starts, as in a real attempt
                    [_page] call EEM_fnc_dockTab;
                    uiNamespace setVariable ["EEM_dockFlow", _st select 5];
                    uiNamespace setVariable ["EEM_dockFlowAt", diag_tickTime];
                    _first = [];
                    for "_i" from 0 to 7 do {
                        if ((_st select 0) == "connecting") then { missionNamespace setVariable ["EEM_connected", (_i mod 2) == 1]; };
                        [] call EEM_fnc_dockRefresh;
                        if ((_i mod 3) == 2) then { [] call EEM_fnc_dockLayout; };
                        if ((_i mod 3) == 1) then { ["auto"] call EEM_fnc_dockLayout; };
                        _now = call _snap;
                        _chg = uiNamespace getVariable ["EEM_dockVisChanges", -1];
                        _ticks192 = _ticks192 + 1;
                        if (_i == 1) then { _first = _now; };
                        if (_i > 1) then {
                            if (!(_now isEqualTo _first)) then { _bad192 pushBack format ["%1/page %2 tick %3: shown %4 then %5", _st select 0, _page, _i, (_first - _now), (_now - _first)]; };
                            if (!(_chg isEqualTo 0)) then { _bad192 pushBack format ["%1/page %2 tick %3: the refresh changed %4 controls", _st select 0, _page, _i, _chg]; };
                        };
                    };
                } forEach (_st select 7);
            } forEach _states192;
            { missionNamespace setVariable [_x, _mOld192 select _forEachIndex]; } forEach _mv192;
            { uiNamespace setVariable [_x, _uOld192 select _forEachIndex]; } forEach _uv192;
        };
        ["AT192a.dockStableVisibility", (count _bad192) == 0, format ["%1 ticks in %2 states, %3", _ticks192, count _states192, _bad192 select [0, 6]]] call EEM_fnc_atCheck;

        // (b) needs a scheduled thread and frames.
        if (!canSuspend) then {
            ["AT192b.dockNoFlickerScheduled", false, "not scheduled", "the autotest thread cannot wait here"] call EEM_fnc_atCheck;
        } else {
            [0] call EEM_fnc_dockTab;
            uiNamespace setVariable ["EEM_at192Frames", []];
            private _eh192 = addMissionEventHandler ["EachFrame", {
                private _d = findDisplay 313;
                private _s = [];
                { if (((ctrlIDC _x) >= 313850) && {(ctrlIDC _x) < 314300} && {ctrlShown _x}) then { _s pushBack (ctrlIDC _x); }; } forEach (allControls _d);
                private _k = str [missionNamespace getVariable ["EEM_connected", false], call EEM_fnc_actSid, uiNamespace getVariable ["EEM_dockFlow", ""], missionNamespace getVariable ["EEM_dockTab", 0]];
                (uiNamespace getVariable ["EEM_at192Frames", []]) pushBack [_k, _s];
            }];
            private _t192 = diag_tickTime;
            while { (diag_tickTime - _t192) < 2 } do {
                [] call EEM_fnc_dockRefresh;
                uiSleep 0.05;
            };
            removeMissionEventHandler ["EachFrame", _eh192];
            private _fr192 = uiNamespace getVariable ["EEM_at192Frames", []];
            uiNamespace setVariable ["EEM_at192Frames", nil];
            private _flips192 = [];
            for "_i" from 2 to ((count _fr192) - 1) do {
                private _a = _fr192 select (_i - 1);
                private _b = _fr192 select _i;
                if (((_a select 0) isEqualTo (_b select 0)) && {!((_a select 1) isEqualTo (_b select 1))}) then {
                    _flips192 pushBack format ["frame %1: %2 / %3", _i, (_a select 1) - (_b select 1), (_b select 1) - (_a select 1)];
                };
            };
            if ((count _fr192) < 10) then {
                ["AT192b.dockNoFlickerScheduled", false, format ["%1 frames", count _fr192], "EachFrame did not fire in Eden here"] call EEM_fnc_atCheck;
            } else {
                ["AT192b.dockNoFlickerScheduled", (count _flips192) == 0, format ["%1 frames, changes within one state: %2", count _fr192, _flips192 select [0, 6]]] call EEM_fnc_atCheck;
            };
        };
        [_tab192] call EEM_fnc_dockTab;
        if (_fold192) then { ["collapse"] call EEM_fnc_dockAct; };
        [] call EEM_fnc_dockRefresh;
    };

    // AT192c - the "Tell me what is not shared" toggle of the dock: the preference flips, is saved,
    // and the footer names it. Its label was missing from fn_dockPref's table, so the note died on
    // a select -1 after the preference was already written. Flipped twice, so it ends as it began.
    private _u192 = (profileNamespace getVariable ["EEM_unsyncedNotify", true]) isEqualTo true;
    private _n192 = uiNamespace getVariable ["EEM_dockNoteText", ""];
    private _want192 = ["dock.pref.set", (["dock.set.unsynced"] call EEM_fnc_tr), [(["dock.pref.off"] call EEM_fnc_tr), (["dock.pref.on"] call EEM_fnc_tr)] select (!_u192)] call EEM_fnc_tr;
    uiNamespace setVariable ["EEM_dockNoteText", "at192c"];
    ["prefUnsynced"] call EEM_fnc_dockAct;
    private _u192b = (profileNamespace getVariable ["EEM_unsyncedNotify", true]) isEqualTo true;
    private _got192 = uiNamespace getVariable ["EEM_dockNoteText", ""];
    ["prefUnsynced"] call EEM_fnc_dockAct;
    private _u192c = (profileNamespace getVariable ["EEM_unsyncedNotify", true]) isEqualTo true;
    profileNamespace setVariable ["EEM_unsyncedNotify", _u192];
    ["AT192c.dockPrefUnsynced", (_u192b isEqualTo (!_u192)) && {(_u192c isEqualTo _u192)} && {_got192 isEqualTo _want192}, format ["before=%1 after one click=%2 after two=%3 footer=%4 (want %5)", _u192, _u192b, _u192c, _got192, _want192]] call EEM_fnc_atCheck;

    // AT192d - the two safety buttons of the Versions page reach their own case of fn_dockAct.
    // They once sat inside confirmYes's inner switch and every click fell to "unknown id". With
    // no row picked, "Restore selected" asks for one; "Keep a safety copy now" answers kept or
    // empty, never silence. fn_safetyCopy pushes into the profile array in place, trims it to 5
    // and saves the profile, so the list is copied (+) before the click and put back and saved after.
    private _lb192 = [314072] call EEM_fnc_dockCtrl;
    if (!isNull _lb192) then { _lb192 lbSetCurSel -1; };
    uiNamespace setVariable ["EEM_dockNoteText", "at192d"];
    ["safetySel"] call EEM_fnc_dockAct;
    private _sel192 = uiNamespace getVariable ["EEM_dockNoteText", ""];
    private _sc192 = +(profileNamespace getVariable ["EEM_safetyCopies", []]);
    private _sq192 = profileNamespace getVariable ["EEM_safetySeq", 0];
    private _sl192 = uiNamespace getVariable ["EEM_safetyLast", nil];
    private _sg192 = uiNamespace getVariable ["EEM_safetyLastSig", nil];
    uiNamespace setVariable ["EEM_dockNoteText", "at192d"];
    ["safetyKeep"] call EEM_fnc_dockAct;
    private _keep192 = uiNamespace getVariable ["EEM_dockNoteText", ""];
    profileNamespace setVariable ["EEM_safetyCopies", _sc192];
    profileNamespace setVariable ["EEM_safetySeq", _sq192];
    saveProfileNamespace;
    if (isNil "_sl192") then { uiNamespace setVariable ["EEM_safetyLast", nil]; } else { uiNamespace setVariable ["EEM_safetyLast", _sl192]; };
    if (isNil "_sg192") then { uiNamespace setVariable ["EEM_safetyLastSig", nil]; } else { uiNamespace setVariable ["EEM_safetyLastSig", _sg192]; };
    uiNamespace setVariable ["EEM_dockNoteText", _n192];
    // The footer moved off the marker: before the fix it stayed, the click only logged "unknown id".
    private _kept192 = !(_keep192 in ["at192d", ""]);
    ["AT192d.dockSafetyButtons", (_sel192 isEqualTo (["dock.safety.pick"] call EEM_fnc_tr)) && {_kept192}, format ["restore selected=%1 keep now=%2", _sel192, _keep192]] call EEM_fnc_atCheck;

    // AT192e - where a problem report goes, in this order: Discord, the Steam bug
    // discussion, GitHub issues. Each button of the report page is clicked through its own action
    // string (buttonAction, so a button wired to the wrong link fails), must name its own address
    // in the footer and, when the clipboard reads back in this run, leave it there. The order is
    // the page's row table, the one fn_dockLayout stacks. Footer and clipboard are put back.
    private _n192e = uiNamespace getVariable ["EEM_dockNoteText", ""];
    private _clip192e = copyFromClipboard;
    copyToClipboard "EEM_at192e";
    private _canClip192e = (copyFromClipboard isEqualTo "EEM_at192e");
    private _want192e = [[314244, "https://discord.gg/9nv24TgwMu"], [314247, "https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/"], [314248, "https://github.com/FreeProject089/EdenEditorMultiplayer/issues"]];
    private _rows192e = [];
    { _rows192e append (_x select 1); } forEach (["rows", 313877] call EEM_fnc_dockGeom);
    private _bad192e = [];
    private _at192e = -1;
    private _busy192e = [];
    // Preconditions, measured on the Discord button (check_dialog proves it is wired): the dock is
    // open, and buttonAction hands back a config action here. Without them this run skips.
    private _d192e = [314244] call EEM_fnc_dockCtrl;
    private _skip192e = "";
    if (isNull _d192e) then { _skip192e = "Eden display not open"; };
    if ((_skip192e == "") && {(buttonAction _d192e) isEqualTo ""}) then { _skip192e = "buttonAction returns no config action here"; };
    if (_skip192e != "") then { _want192e = []; };
    {
        private _idc = _x select 0;
        private _url = _x select 1;
        private _row = _rows192e find _idc;
        if (_row <= _at192e) then { _bad192e pushBack format ["%1 at row %2, not after the previous one", _idc, _row]; };
        _at192e = _row;
        private _c = [_idc] call EEM_fnc_dockCtrl;
        if (isNull _c) then {
            _bad192e pushBack format ["%1 is not in the dock", _idc];
        } else {
            uiNamespace setVariable ["EEM_dockNoteText", "at192e"];
            // The marker and the link must not land in the same frame: Windows hands a fresh clipboard
            // to its listeners (the clipboard history), and a second write made while they hold it is
            // lost. A player never copies twice in one frame; the test did (runs of 2026-12-16 16:48
            // and 2026-12-17 12:30 lost the first link that way), so it lets the marker settle first.
            if (_canClip192e) then { copyToClipboard "EEM_at192e"; uiSleep 0.4; };
            call compile (buttonAction _c);
            private _note = uiNamespace getVariable ["EEM_dockNoteText", ""];
            if (!(_note isEqualTo (["dock.link.copied", _url] call EEM_fnc_tr))) then { _bad192e pushBack format ["%1 footer: %2", _idc, _note]; };
            // The clipboard is the OS's, shared with every program: another one holding it open makes a
            // write fail for that moment (run of 2026-12-16 16:48: the first button only, the next two
            // fine, the next run fine). So: wait for the address with a deadline in frames, and when
            // the clipboard still holds the marker, measure whether the game can write it at all right
            // now. Not writable: that one read is not measured (said in the detail, the footer still
            // counts). Writable: the button did not copy, a FAIL as before.
            if (_canClip192e) then {
                private _f0 = diag_frameNo;
                waitUntil { (copyFromClipboard isEqualTo _url) || {(diag_frameNo - _f0) > 30} };
                private _got = copyFromClipboard;
                if (!(_got isEqualTo _url)) then {
                    copyToClipboard "EEM_at192e_probe";
                    if ((_got isEqualTo "EEM_at192e") && {!(copyFromClipboard isEqualTo "EEM_at192e_probe")}) then {
                        _busy192e pushBack _idc;
                        diag_log text format ["[EEM-AT] AT192e: clipboard not writable by the game at button %1 (probe failed too), that read not measured", _idc];
                    } else {
                        _bad192e pushBack format ["%1 clipboard: %2 after %3 frames", _idc, _got, diag_frameNo - _f0];
                    };
                };
            };
        };
    } forEach _want192e;
    // An address nobody offers copies nothing and leaves the footer alone (the copyLink refusal).
    uiNamespace setVariable ["EEM_dockNoteText", "at192e"];
    ["copyLink", "at192e-none"] call EEM_fnc_dockAct;
    if (!((uiNamespace getVariable ["EEM_dockNoteText", ""]) isEqualTo "at192e")) then { _bad192e pushBack "an unknown link changed the footer"; };
    copyToClipboard _clip192e;
    uiNamespace setVariable ["EEM_dockNoteText", _n192e];
    if (_skip192e != "") then {
        ["AT192e.reportWhereToSend", false, format ["not measured: %1", _skip192e], _skip192e] call EEM_fnc_atCheck;
    } else {
        ["AT192e.reportWhereToSend", (count _bad192e) == 0, format ["clipboard read back=%1 problems=%2 clipboard busy (not measured) at=%3", _canClip192e, _bad192e, _busy192e]] call EEM_fnc_atCheck;
    };

    // AT193 - rebindable shortcuts (fn_keys, fn_keyDown, fn_keysDock): the combination's form, the
    // config values Eden writes, the refusals and conflicts, the profile round trip, clear and reset,
    // the handler on simulated key events (dry: the action is recorded, not run), the edit-box rule,
    // and the menu text. Not simulated here: a real key reaching display 313, the key repeat of a
    // held key, KeyUp, how the menu strip looks, and keyName on another keyboard layout.
    // The profile value is put back as it was (nil stays nil) and the table reloaded.
    private _k193 = profileNamespace getVariable "EEM_keys";
    private _had193 = !isNil "_k193";
    if (_had193) then { _k193 = +_k193; };
    profileNamespace setVariable ["EEM_keys", nil];
    ["load"] call EEM_fnc_keys;
    private _ck193 = ["code", [37, false, true, true]] call EEM_fnc_keys;
    private _kn193 = keyName 18;
    diag_log text format ["[EEM-AT] AT193: keyName 18 = %1 (raw), Ctrl+Alt+K = %2, menuSetShortcut in this game: %3", str _kn193, _ck193, (count (supportInfo "b:menusetshortcut*")) > 0];

    // AT193a - code <-> parts <-> text: Eden's form (dik + 512 Ctrl + 1024 Shift + 2048 Alt).
    private _tx193 = ["text", 1554] call EEM_fnc_keys;
    private _pt193 = _tx193 splitString "+";
    private _a193 = ((["code", [18, true, true, false]] call EEM_fnc_keys) == 1554)
        && {(["split", 1554] call EEM_fnc_keys) isEqualTo [18, true, true, false]}
        && {(["code", [16, false, false, true]] call EEM_fnc_keys) == 2064}
        && {(["split", 2064] call EEM_fnc_keys) isEqualTo [16, false, false, true]}
        && {(["split", _ck193] call EEM_fnc_keys) isEqualTo [37, false, true, true]}
        && {(["split", 512] call EEM_fnc_keys) isEqualTo []}
        && {(["split", -1] call EEM_fnc_keys) isEqualTo []}
        && {(count _pt193) == 3}
        && {(_pt193 select 0) isEqualTo (["keys.mod.ctrl"] call EEM_fnc_tr)}
        && {(_pt193 select 1) isEqualTo (["keys.mod.shift"] call EEM_fnc_tr)}
        && {((_pt193 select 2) find """") < 0}
        && {(["text", -1] call EEM_fnc_keys) isEqualTo (["keys.none"] call EEM_fnc_tr)};
    ["AT193a.keysComboForm", _a193, format ["text 1554=%1 split 1554=%2 split Ctrl+Alt+K=%3", _tx193, ["split", 1554] call EEM_fnc_keys, ["split", _ck193] call EEM_fnc_keys]] call EEM_fnc_atCheck;

    // AT193b - the values of a config shortcuts[], as 3den.pbo writes them (number or text sum).
    // The tab form is joined with +, not format: "%11024" reads as placeholder %11 (run of
    // 2026-12-11 00:33: the middle term vanished, 559). "0x00050000 + 0" (ctrlShortcutButton) is
    // not a keyboard code: parsed as a number, then left out of Eden's table (AT193c).
    private _cf193 = [57, "512 + 0x1F", "512 + " + (toString [9]) + "1024 + 0x2F", "1024+0x19", "0x00050000 + 0", "abc"] apply { ["cfgCode", _x] call EEM_fnc_keys };
    ["AT193b.keysConfigValues", _cf193 isEqualTo [57, 543, 1583, 1049, 327680, -1], str _cf193] call EEM_fnc_atCheck;

    // AT193c - Eden's own shortcuts are read from the live config: Ctrl+S is there and essential,
    // Ctrl+F (search, a config entry not on the refuse list) is there and not essential, and EEM's
    // old Ctrl+Shift+E is not (config.cpp carries no EEM key any more).
    private _ed193 = ["eden"] call EEM_fnc_keys;
    private _c193 = (_ed193 findIf { ((_x select 0) == 543) && {(_x select 2) isEqualTo true} }) >= 0;
    private _f193 = (_ed193 findIf { ((_x select 0) == 545) && {!((_x select 2) isEqualTo true)} }) >= 0;
    private _e193 = (_ed193 findIf { (_x select 0) == 1554 }) < 0;
    private _kb193 = (_ed193 findIf { (count (["split", _x select 0] call EEM_fnc_keys)) != 4 }) < 0;
    ["AT193c.keysEdenTable", _c193 && _f193 && _e193 && _kb193, format ["%1 entries, Ctrl+S essential=%2 Ctrl+F named=%3 no Ctrl+Shift+E=%4 keyboard codes only=%5", count _ed193, _c193, _f193, _e193, _kb193]] call EEM_fnc_atCheck;

    // AT193d - what a new combination meets, on the defaults.
    private _d193 = [
        ["check", "toggle", 1584] call EEM_fnc_keys,
        ["check", "toggle", 543] call EEM_fnc_keys,
        ["check", "toggle", 18] call EEM_fnc_keys,
        ["check", "toggle", 541] call EEM_fnc_keys,
        ["check", "toggle", 545] call EEM_fnc_keys,
        ["check", "toggle", 1554] call EEM_fnc_keys,
        ["check", "toggle", -1] call EEM_fnc_keys,
        ["check", "nope", 1554] call EEM_fnc_keys,
        ["check", "toggle", _ck193] call EEM_fnc_keys
    ] apply { _x select 0 };
    // The free combination may be named by a mod's own Eden entry: then it is "eden", still accepted.
    ["AT193d.keysVerdicts", ((_d193 select [0, 8]) isEqualTo ["conflict", "reserved", "needMod", "invalid", "eden", "ok", "ok", "unknown"]) && {(_d193 select 8) in ["ok", "eden"]}, str _d193] call EEM_fnc_atCheck;

    // AT193e - a new key is stored as the only difference from the defaults, read back from the
    // profile after the cached table is dropped, and removed when the default comes back.
    private _s193 = (["set", "toggle", _ck193] call EEM_fnc_keys) select 0;
    private _p193 = profileNamespace getVariable ["EEM_keys", []];
    uiNamespace setVariable ["EEM_keysTable", nil];
    private _g193 = ["get", "toggle"] call EEM_fnc_keys;
    private _o193 = ["find", 1554] call EEM_fnc_keys;
    private _b193 = (["set", "toggle", 1554] call EEM_fnc_keys) select 0;
    private _n193 = isNil { profileNamespace getVariable "EEM_keys" };
    ["AT193e.keysPersist", (_s193 in ["ok", "eden"]) && {_p193 isEqualTo [["toggle", _ck193]]} && {_g193 == _ck193} && {_o193 == ""} && {_b193 == "ok"} && {_n193}, format ["set=%1 stored=%2 read back=%3 old key bound to=%4 back=%5 profile empty=%6", _s193, _p193, _g193, _o193, _b193, _n193]] call EEM_fnc_atCheck;

    // AT193f - clear one, change another, then Reset to defaults puts both back.
    ["set", "ping", -1] call EEM_fnc_keys;
    private _cl193 = [["get", "ping"] call EEM_fnc_keys, ["find", 2064] call EEM_fnc_keys];
    ["set", "mine", _ck193] call EEM_fnc_keys;
    ["reset"] call EEM_fnc_keys;
    private _rs193 = [["get", "ping"] call EEM_fnc_keys, ["get", "mine"] call EEM_fnc_keys, isNil { profileNamespace getVariable "EEM_keys" }];
    ["AT193f.keysClearReset", (_cl193 isEqualTo [-1, ""]) && {_rs193 isEqualTo [2064, 1582, true]}, format ["cleared=%1 after reset=%2", _cl193, _rs193]] call EEM_fnc_atCheck;

    // AT193g - the handler, on simulated key events (dry): the new keys fire the action, the old
    // ones do nothing, a repeat while held does not fire again, and a press after KeyUp does.
    ["set", "toggle", _ck193] call EEM_fnc_keys;
    uiNamespace setVariable ["EEM_keysDry", true];
    uiNamespace setVariable ["EEM_keysCapture", []];
    private _h193 = [];
    ["up"] call EEM_fnc_keyDown;
    uiNamespace setVariable ["EEM_keysLast", []];
    _h193 pushBack ([displayNull, 37, false, true, true] call EEM_fnc_keyDown);
    _h193 pushBack ((uiNamespace getVariable ["EEM_keysLast", []]) param [0, ""]);
    uiNamespace setVariable ["EEM_keysLast", []];
    _h193 pushBack ([displayNull, 37, false, true, true] call EEM_fnc_keyDown);
    _h193 pushBack ((uiNamespace getVariable ["EEM_keysLast", []]) param [0, ""]);
    ["up"] call EEM_fnc_keyDown;
    _h193 pushBack ([displayNull, 18, true, true, false] call EEM_fnc_keyDown);
    _h193 pushBack ((uiNamespace getVariable ["EEM_keysLast", []]) param [0, ""]);
    ["up"] call EEM_fnc_keyDown;
    _h193 pushBack ([displayNull, 37, false, true, true] call EEM_fnc_keyDown);
    _h193 pushBack ((uiNamespace getVariable ["EEM_keysLast", []]) param [0, ""]);
    ["up"] call EEM_fnc_keyDown;
    ["AT193g.keysHandlerFiresBound", _h193 isEqualTo [true, "toggle", true, "", false, "", true, "toggle"], format ["new / repeat / old / after KeyUp = %1", _h193]] call EEM_fnc_atCheck;

    // AT193h - typing is never a shortcut: an edit box (CT_EDIT 2) blocks, a button (1) or a combo
    // (4) does not. Then for real: the bound keys with the dock's command line focused do nothing.
    private _ty193 = [["typing", 2] call EEM_fnc_keys, ["typing", 1] call EEM_fnc_keys, ["typing", 4] call EEM_fnc_keys];
    ["AT193h.keysTypingRule", _ty193 isEqualTo [true, false, false], str _ty193] call EEM_fnc_atCheck;
    private _tab193 = missionNamespace getVariable ["EEM_dockTab", 0];
    private _cards193 = uiNamespace getVariable ["EEM_dockCards", createHashMap];
    private _user193 = uiNamespace getVariable ["EEM_dockCardUser", createHashMap];
    if (_cards193 isEqualType createHashMap) then { _cards193 = +_cards193; };
    if (_user193 isEqualType createHashMap) then { _user193 = +_user193; };
    private _g313 = [313850] call EEM_fnc_dockCtrl;
    private _skip193 = "";
    private _r193 = [];
    private _ed313 = controlNull;
    private _f0193 = controlNull;
    if ((isNull _d) || {isNull _g313} || {!(ctrlShown _g313)} || {(missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true}) then {
        _skip193 = "dock hidden, folded or Eden not open";
    } else {
        [4] call EEM_fnc_dockTab;
        ["cmd", 313874] call EEM_fnc_dockCardOpen;
        [] call EEM_fnc_dockRefresh;
        _ed313 = [313930] call EEM_fnc_dockCtrl;
        _f0193 = focusedCtrl _d;
        if ((isNull _ed313) || {!(ctrlShown _ed313)}) then {
            _skip193 = "the command line is not on screen";
        } else {
            ctrlSetFocus _ed313;
            if (!((focusedCtrl _d) isEqualTo _ed313)) then {
                _skip193 = format ["focusedCtrl does not report the focused edit box (%1)", focusedCtrl _d];
            } else {
                ["up"] call EEM_fnc_keyDown;
                uiNamespace setVariable ["EEM_keysLast", []];
                _r193 = [[_d, 37, false, true, true] call EEM_fnc_keyDown, (uiNamespace getVariable ["EEM_keysLast", []]) param [0, ""]];
                ["up"] call EEM_fnc_keyDown;
            };
            if (!isNull _f0193) then { ctrlSetFocus _f0193; };
        };
        uiNamespace setVariable ["EEM_dockCards", _cards193];
        uiNamespace setVariable ["EEM_dockCardUser", _user193];
        [_tab193] call EEM_fnc_dockTab;
    };
    if (_skip193 != "") then {
        ["AT193i.keysEditFocusBlocks", false, format ["not measured: %1", _skip193], _skip193] call EEM_fnc_atCheck;
    } else {
        ["AT193i.keysEditFocusBlocks", _r193 isEqualTo [false, ""], format ["taken / fired with the command line focused = %1", _r193]] call EEM_fnc_atCheck;
    };
    // AT193k - the wait for new keys (a click on a Settings row), on simulated key events: a
    // modifier alone keeps waiting, a refused combination keeps waiting and changes nothing,
    // Delete clears the key and ends the wait, the same Delete still held is EEM's (never Eden's
    // delete), Esc ends a wait with nothing changed, a free combination is taken. Every key
    // returns true: none of them reaches Eden. The footer line is put back.
    private _nt193 = uiNamespace getVariable ["EEM_dockNoteText", ""];
    private _w193 = [];
    private _capOn = { (count (uiNamespace getVariable ["EEM_keysCapture", []])) == 2 };
    // From the defaults: AT193g and AT193i leave toggle on Ctrl+Alt+K (run of 2026-12-11 00:33).
    ["reset"] call EEM_fnc_keys;
    ["up"] call EEM_fnc_keyDown;
    uiNamespace setVariable ["EEM_keysCapture", ["toggle", diag_tickTime]];
    _w193 pushBack [[displayNull, 29, false, true, false] call EEM_fnc_keyDown, call _capOn];
    ["up"] call EEM_fnc_keyDown;
    _w193 pushBack [[displayNull, 31, false, true, false] call EEM_fnc_keyDown, call _capOn, ["get", "toggle"] call EEM_fnc_keys];
    ["up"] call EEM_fnc_keyDown;
    _w193 pushBack [[displayNull, 211, false, false, false] call EEM_fnc_keyDown, call _capOn, ["get", "toggle"] call EEM_fnc_keys];
    uiNamespace setVariable ["EEM_keysLast", []];
    _w193 pushBack [[displayNull, 211, false, false, false] call EEM_fnc_keyDown, call _capOn, (uiNamespace getVariable ["EEM_keysLast", []]) param [0, ""]];
    ["up"] call EEM_fnc_keyDown;
    uiNamespace setVariable ["EEM_keysCapture", ["toggle", diag_tickTime]];
    _w193 pushBack [[displayNull, 1, false, false, false] call EEM_fnc_keyDown, call _capOn, ["get", "toggle"] call EEM_fnc_keys];
    ["up"] call EEM_fnc_keyDown;
    uiNamespace setVariable ["EEM_keysCapture", ["toggle", diag_tickTime]];
    _w193 pushBack [[displayNull, 37, false, true, true] call EEM_fnc_keyDown, call _capOn, ["get", "toggle"] call EEM_fnc_keys];
    ["up"] call EEM_fnc_keyDown;
    uiNamespace setVariable ["EEM_keysCapture", []];
    ["reset"] call EEM_fnc_keys;
    uiNamespace setVariable ["EEM_dockNoteText", _nt193];
    private _want193 = [[true, true], [true, true, 1554], [true, false, -1], [true, false, ""], [true, false, -1], [true, false, _ck193]];
    ["AT193k.keysCaptureWait", _w193 isEqualTo _want193, format ["modifier / Ctrl+S / Delete / Delete held / Esc / Ctrl+Alt+K = %1", _w193]] call EEM_fnc_atCheck;
    uiNamespace setVariable ["EEM_keysDry", false];

    // AT193j - the menu shows the current keys: the toggle entry carries the bound combination,
    // an entry with no shortcut is its plain text, a cleared one loses its keys; then the real
    // menu strip is repainted and every EEM entry found (as AT152).
    // Bound here, not inherited: AT193k ends on the defaults (run of 2026-12-11 00:33 read Ctrl+Shift+E).
    ["set", "toggle", _ck193] call EEM_fnc_keys;
    private _m193 = [["menuText", "eden.EEM_MToggle"] call EEM_fnc_keys, ["menuText", "eden.EEM_MConnect"] call EEM_fnc_keys];
    ["set", "toggle", -1] call EEM_fnc_keys;
    _m193 pushBack (["menuText", "eden.EEM_MToggle"] call EEM_fnc_keys);
    ["reset"] call EEM_fnc_keys;
    private _mok193 = ((_m193 select 0) isEqualTo (["keys.menu", ["eden.EEM_MToggle"] call EEM_fnc_tr, ["text", _ck193] call EEM_fnc_keys] call EEM_fnc_tr))
        && {(_m193 select 1) isEqualTo (["eden.EEM_MConnect"] call EEM_fnc_tr)}
        && {(_m193 select 2) isEqualTo (["eden.EEM_MToggle"] call EEM_fnc_tr)};
    private _mn193 = ["menu"] call EEM_fnc_keys;
    private _mw193 = count (["menu"] call EEM_fnc_uiStrings);
    if (isNull _d) then {
        ["AT193j.keysMenuText", _mok193, format ["texts=%1 (no Eden display: the menu strip is not measured)", _m193]] call EEM_fnc_atCheck;
    } else {
        ["AT193j.keysMenuText", _mok193 && {_mn193 == _mw193}, format ["texts=%1 menu entries set=%2 of %3", _m193, _mn193, _mw193]] call EEM_fnc_atCheck;
    };

    // Put the profile back as it was, then the table and the menu from it.
    if (_had193) then { profileNamespace setVariable ["EEM_keys", _k193]; } else { profileNamespace setVariable ["EEM_keys", nil]; };
    saveProfileNamespace;
    ["load"] call EEM_fnc_keys;
    ["menu"] call EEM_fnc_keys;
    uiNamespace setVariable ["EEM_keysCapture", []];
    uiNamespace setVariable ["EEM_keysLast", nil];
    diag_log text format ["[EEM] atUi: shortcuts restored, profile EEM_keys=%1", profileNamespace getVariable ["EEM_keys", "<nil>"]];

    // AT194 - the command line's answer area (fn_cmdOut, listbox 314261): help grouped by theme,
    // an unknown word, a long answer wrapped to the card, a command that says nothing, the
    // history behind Up / Down and Enter. Everything it touches is put back at the end.
    private _o194 = uiNamespace getVariable ["EEM_cmdOut", ["", []]];
    private _h194 = uiNamespace getVariable ["EEM_cmdHist", []];
    private _ha194 = uiNamespace getVariable ["EEM_cmdHistAt", 0];
    private _nt194 = uiNamespace getVariable ["EEM_dockNoteText", ""];
    private _ny194 = uiNamespace getVariable ["EEM_dockNoteType", 0];
    private _tab194 = missionNamespace getVariable ["EEM_dockTab", 0];
    private _cards194 = uiNamespace getVariable ["EEM_dockCards", createHashMap];
    private _user194 = uiNamespace getVariable ["EEM_dockCardUser", createHashMap];
    private _ed194 = [313930] call EEM_fnc_dockCtrl;
    private _et194 = "";
    private _lb194 = controlNull;
    private _want194 = [];
    private _got194 = [];
    private _rows194 = [];
    private _n194 = 0;
    private _k194 = 0;
    private _ok194 = false;
    private _skip194 = "";
    private _long194 = "";
    private _hk194 = [];
    private _srv194 = [];
    private _col194 = [];
    if (_o194 isEqualType []) then { _o194 = +_o194; };
    if (_h194 isEqualType []) then { _h194 = +_h194; };
    if (_cards194 isEqualType createHashMap) then { _cards194 = +_cards194; };
    if (_user194 isEqualType createHashMap) then { _user194 = +_user194; };
    if (!isNull _ed194) then { _et194 = ctrlText _ed194; };

    // a. help: seven theme lines in the area, the footer only says where to look.
    ["help"] call EEM_fnc_dockCmd;
    _want194 = ["help", [[(["cmd.help.session"] call EEM_fnc_tr), 0], [(["cmd.help.copies"] call EEM_fnc_tr), 0], [(["cmd.help.versions"] call EEM_fnc_tr), 0], [(["cmd.help.files"] call EEM_fnc_tr), 0], [(["cmd.help.settings"] call EEM_fnc_tr), 0], [(["cmd.help.panel"] call EEM_fnc_tr), 0], [(["cmd.help.diag"] call EEM_fnc_tr), 0], [(["cmd.helpFoot"] call EEM_fnc_tr), 0]]];
    _got194 = uiNamespace getVariable ["EEM_cmdOut", []];
    ["AT194a.cmdHelpGrouped", (_got194 isEqualTo _want194) && {(uiNamespace getVariable ["EEM_dockNoteText", ""]) isEqualTo (["cmd.helpFoot"] call EEM_fnc_tr)}, format ["%1 entries, footer=%2", count (_got194 param [1, []]), uiNamespace getVariable ["EEM_dockNoteText", ""]]] call EEM_fnc_atCheck;

    // b. On screen: the card open, the area shows "> help" then every wrapped row, none wider
    // than the card holds, at least its minimum height (LN(4) = 18.5 units).
    _lb194 = [314261] call EEM_fnc_dockCtrl;
    if ((isNull _d) || {isNull _lb194} || {(missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true} || {!(ctrlShown ([313850] call EEM_fnc_dockCtrl))}) then {
        _skip194 = "dock hidden, folded or Eden not open";
    } else {
        [4] call EEM_fnc_dockTab;
        ["cmd", 313874] call EEM_fnc_dockCardOpen;
        [] call EEM_fnc_dockRefresh;
        _n194 = ["rows"] call EEM_fnc_cmdOut;
        _rows194 = ["> help"];
        { _rows194 append (["wrap", (_x select 0), _n194] call EEM_fnc_cmdOut); } forEach (_got194 param [1, []]);
        _got194 = [];
        for "_i" from 0 to ((lbSize _lb194) - 1) do { _got194 pushBack (_lb194 lbText _i); };
        _k194 = 0;
        { _k194 = _k194 max (count _x); } forEach _got194;
        _ok194 = (_got194 isEqualTo _rows194) && {ctrlShown _lb194} && {_k194 <= _n194} && {((ctrlPosition _lb194) select 3) >= (18.4 * pixelH * pixelGrid * 0.5)};
        // Scroll: the rows need more than the box shows on a short dock; logged, the engine draws the bar.
        ["AT194b.cmdAreaShown", _ok194, format ["rows=%1 (want %2) widest=%3 of %4 chars, height=%5 units, needs about %6 units of rows", count _got194, count _rows194, _k194, _n194, ((ctrlPosition _lb194) select 3) / (pixelH * pixelGrid * 0.5), (count _got194) * 3.96]] call EEM_fnc_atCheck;
    };
    if (_skip194 != "") then { ["AT194b.cmdAreaShown", false, format ["not measured: %1", _skip194], _skip194] call EEM_fnc_atCheck; };

    // c. An unknown word: one warning line in the area and in the footer.
    ["nosuchword194"] call EEM_fnc_dockCmd;
    _got194 = uiNamespace getVariable ["EEM_cmdOut", []];
    ["AT194c.cmdUnknown", (_got194 isEqualTo ["nosuchword194", [[(["cmd.unknown", "nosuchword194"] call EEM_fnc_tr), 1]]]) && {(uiNamespace getVariable ["EEM_dockNoteType", 0]) isEqualTo 1}, str _got194] call EEM_fnc_atCheck;

    // d. A long answer is wrapped, never cut: rows within the width, and the words joined back
    // give the text again. A command that says nothing still answers ("Done"). Outside a
    // command, a note is not the area's (it keeps its toast).
    _long194 = "";
    for "_i" from 1 to 40 do { _long194 = _long194 + format ["word%1 ", _i]; };
    _long194 = _long194 + "https://edeneditor-multiplayer.netlify.app/docs/user/panel-settings/#command-line-with-a-very-long-anchor-name-that-goes-on";
    _rows194 = ["wrap", _long194, 30] call EEM_fnc_cmdOut;
    _k194 = 0;
    { _k194 = _k194 max (count _x); } forEach _rows194;
    _got194 = [];
    { _got194 append ((_x select [2]) splitString " "); } forEach (_rows194 select [1, (count _rows194) - 1]);
    _got194 = ((_rows194 select 0) splitString " ") + _got194;
    _ok194 = ((count _rows194) > 5) && {_k194 <= 30} && {(count (_got194 select { (count _x) < 28 })) >= 40};
    ["begin", "at194 quiet"] call EEM_fnc_cmdOut;
    ["end"] call EEM_fnc_cmdOut;
    _want194 = ["at194 quiet", [[(["cmd.ran"] call EEM_fnc_tr), 0]]];
    _ok194 = _ok194 && {(uiNamespace getVariable ["EEM_cmdOut", []]) isEqualTo _want194} && {!(["catch", "at194 outside", 0] call EEM_fnc_cmdOut)} && {(uiNamespace getVariable ["EEM_cmdOut", []]) isEqualTo _want194};
    ["AT194d.cmdWrapAndQuiet", _ok194, format ["%1 rows, widest %2 of 30, area=%3", count _rows194, _k194, uiNamespace getVariable ["EEM_cmdOut", []]]] call EEM_fnc_atCheck;

    // e. History and Enter on the real edit box: Up, Up, Down, Down walk the lines typed, Enter
    // runs what the box holds.
    if (isNull _ed194) then {
        ["AT194e.cmdHistoryKeys", false, "not measured: no command line edit box", "no command line edit box"] call EEM_fnc_atCheck;
    } else {
        _ed194 ctrlSetText "";
        { _hk194 pushBack [["key", [_ed194, _x, false, false, false]] call EEM_fnc_cmdOut, ctrlText _ed194]; } forEach [200, 200, 208, 208];
        _hk194 pushBack [["key", [_ed194, 200, false, true, false]] call EEM_fnc_cmdOut, ctrlText _ed194];
        _ed194 ctrlSetText "help";
        _hk194 pushBack [["key", [_ed194, 28, false, false, false]] call EEM_fnc_cmdOut, ctrlText _ed194, (uiNamespace getVariable ["EEM_cmdOut", []]) param [0, ""]];
        _want194 = [[true, "at194 quiet"], [true, "nosuchword194"], [true, "at194 quiet"], [true, ""], [false, ""], [true, "", "help"]];
        ["AT194e.cmdHistoryKeys", _hk194 isEqualTo _want194, format ["up / up / down / down / ctrl+up / enter = %1", _hk194]] call EEM_fnc_atCheck;
    };

    // f. A long answer on screen: an error line wrapped to the card in the error colour, then
    // more lines than any dock height shows, so the box must scroll; nothing is dropped.
    if (_skip194 != "") then {
        ["AT194f.cmdLongScrolls", false, format ["not measured: %1", _skip194], _skip194] call EEM_fnc_atCheck;
    } else {
        ["begin", "at194 long"] call EEM_fnc_cmdOut;
        ["add", _long194, 2] call EEM_fnc_cmdOut;
        for "_i" from 1 to 58 do { ["add", format ["at194 line %1", _i], 0] call EEM_fnc_cmdOut; };
        ["end"] call EEM_fnc_cmdOut;
        [] call EEM_fnc_dockRefresh;
        _n194 = ["rows"] call EEM_fnc_cmdOut;
        _rows194 = ["> at194 long"];
        { _rows194 append (["wrap", (_x select 0), _n194] call EEM_fnc_cmdOut); } forEach ((uiNamespace getVariable ["EEM_cmdOut", []]) param [1, []]);
        _got194 = [];
        for "_i" from 0 to ((lbSize _lb194) - 1) do { _got194 pushBack (_lb194 lbText _i); };
        _col194 = [_lb194 lbColor 1, ["color", "note2"] call EEM_fnc_dockGeom];
        _k194 = 0;
        { _k194 = _k194 + abs (_x - (((_col194 select 1) param [_forEachIndex, 0]))); } forEach (_col194 select 0);
        _ok194 = (_got194 isEqualTo _rows194) && {(count ((uiNamespace getVariable ["EEM_cmdOut", []]) param [1, []])) == 59} && {_k194 < 0.02} && {((lbSize _lb194) * 3.96 * pixelH * pixelGrid * 0.5) > ((ctrlPosition _lb194) select 3)};
        ["AT194f.cmdLongScrolls", _ok194, format ["rows=%1 (want %2), first answer row colour %3, rows need %4 units, box %5 units", count _got194, count _rows194, _col194 select 0, (lbSize _lb194) * 3.96, ((ctrlPosition _lb194) select 3) / (pixelH * pixelGrid * 0.5)]] call EEM_fnc_atCheck;
    };

    // g. The server's reply to a typed command: a note before the reply frame is not the area's,
    // the first note of the reply frame is, the next one is not. In one frame (isNil: unscheduled),
    // as fn_dockTap handles one message.
    isNil {
        ["begin", "at194 server"] call EEM_fnc_cmdOut;
        ["pend", "at194.action"] call EEM_fnc_cmdOut;
        ["add", "at194 sent", 0] call EEM_fnc_cmdOut;
        ["end"] call EEM_fnc_cmdOut;
        uiNamespace setVariable ["EEM_cmdTapFrame", -1];
        _srv194 pushBack (["catch", "at194 early", 0] call EEM_fnc_cmdOut);
        ["tap"] call EEM_fnc_cmdOut;
        _srv194 pushBack (["catch", "at194 verdict", 2] call EEM_fnc_cmdOut);
        _srv194 pushBack (["catch", "at194 after", 0] call EEM_fnc_cmdOut);
    };
    _got194 = uiNamespace getVariable ["EEM_cmdOut", []];
    ["AT194g.cmdServerReply", (_srv194 isEqualTo [false, true, false]) && {_got194 isEqualTo ["at194 server", [["at194 sent", 0], ["at194 verdict", 2]]]}, format ["early / verdict / after = %1, area=%2", _srv194, _got194]] call EEM_fnc_atCheck;

    // Put it all back: the answer, the history, the footer, the box, the cards and the page.
    uiNamespace setVariable ["EEM_cmdOut", _o194];
    uiNamespace setVariable ["EEM_cmdHist", _h194];
    uiNamespace setVariable ["EEM_cmdHistAt", _ha194];
    uiNamespace setVariable ["EEM_cmdCtx", -1];
    uiNamespace setVariable ["EEM_cmdPend", []];
    uiNamespace setVariable ["EEM_cmdRev", (uiNamespace getVariable ["EEM_cmdRev", 0]) + 1];
    uiNamespace setVariable ["EEM_dockNoteText", _nt194];
    uiNamespace setVariable ["EEM_dockNoteType", _ny194];
    if (!isNull _ed194) then { _ed194 ctrlSetText _et194; };
    uiNamespace setVariable ["EEM_dockCards", _cards194];
    uiNamespace setVariable ["EEM_dockCardUser", _user194];
    [_tab194] call EEM_fnc_dockTab;
    [] call EEM_fnc_dockRefresh;
    ["AT194h.cmdStateRestored", ((uiNamespace getVariable ["EEM_cmdOut", []]) isEqualTo _o194) && {(uiNamespace getVariable ["EEM_cmdHist", []]) isEqualTo _h194} && {(uiNamespace getVariable ["EEM_dockNoteText", ""]) isEqualTo _nt194}, format ["answer=%1 history=%2 line(s)", (uiNamespace getVariable ["EEM_cmdOut", []]) param [0, ""], count (uiNamespace getVariable ["EEM_cmdHist", []])]] call EEM_fnc_atCheck;
    uiNamespace setVariable ["EEM_cmdTapFrame", -1];
    diag_log text format ["[EEM] atUi: command line area restored, %1 history line(s)", count _h194];

    // AT195 - public or private, picked in the Host card: kept in the profile, shown "(o) " on the
    // picked button, a wrong value refused. The profile value is put back after.
    private _sv195 = profileNamespace getVariable ["EEM_hostVisibility", nil];
    ["hostVisSet", "private"] call EEM_fnc_dockAct;
    private _a195 = profileNamespace getVariable ["EEM_hostVisibility", ""];
    ["hostVisSet", "secret"] call EEM_fnc_dockAct;
    private _b195 = profileNamespace getVariable ["EEM_hostVisibility", ""];
    [] call EEM_fnc_dockRefresh;
    private _c195 = [314263] call EEM_fnc_dockCtrl;
    private _t195 = "";
    if (!isNull _c195) then { _t195 = ctrlText _c195; };
    ["hostVisSet", "public"] call EEM_fnc_dockAct;
    private _d195 = profileNamespace getVariable ["EEM_hostVisibility", ""];
    ["AT195.hostVisibilityKept", (_a195 isEqualTo "private") && {_b195 isEqualTo "private"} && {(_t195 select [0, 4]) isEqualTo "(o) "} && {_d195 isEqualTo "public"}, format ["private -> %1, refused value -> %2, button=%3, public -> %4", _a195, _b195, _t195, _d195]] call EEM_fnc_atCheck;
    if (isNil "_sv195") then { profileNamespace setVariable ["EEM_hostVisibility", nil]; } else { profileNamespace setVariable ["EEM_hostVisibility", _sv195]; };
    [] call EEM_fnc_dockRefresh;

    // AT196 - the switch message for a running session: lobby.settings with visibility only, the
    // message fn_codeSyncSet uses for allowInit (dry run: built, not sent).
    private _m196 = ["at196-sid", "private", true] call EEM_fnc_sessVisSet;
    private _j196 = "";
    if (_m196 isEqualType createHashMap) then { _j196 = [_m196] call EEM_fnc_msgToJson; };
    private _ok196 = (_m196 isEqualType createHashMap) && {(_m196 getOrDefault ["kind", ""]) isEqualTo "lobby.settings"} && {((_m196 getOrDefault ["settings", createHashMap]) getOrDefault ["visibility", ""]) isEqualTo "private"} && {(count (_m196 getOrDefault ["settings", createHashMap])) == 1};
    private _no196 = ["at196-sid", "hidden", true] call EEM_fnc_sessVisSet;
    ["AT196.visibilitySwitchMessage", _ok196 && {_no196 isEqualTo false}, format ["message=%1, bad value -> %2", _j196, _no196]] call EEM_fnc_atCheck;

    // AT197 - the invite of a private session carries its code, for a member too: the code used
    // at join is bound to the session (fn_panelTap), and the session card says private.
    private _svJ197 = missionNamespace getVariable ["EEM_joinedCode", []];
    private _svV197 = missionNamespace getVariable ["EEM_sessVis", []];
    missionNamespace setVariable ["EEM_joinedCode", ["at197-sid", "AT197CODE"]];
    missionNamespace setVariable ["EEM_sessVis", ["at197-sid", "private"]];
    private _c197 = ["code", "at197-sid"] call EEM_fnc_dockInvite;
    private _o197 = ["code", "other-sid"] call EEM_fnc_dockInvite;
    private _v197 = ["vis", "at197-sid"] call EEM_fnc_dockInvite;
    private _i197 = ["build", _c197, "at197-sid"] call EEM_fnc_dockInvite;
    private _p197 = ["parse", _i197] call EEM_fnc_dockInvite;
    missionNamespace setVariable ["EEM_joinedCode", _svJ197];
    missionNamespace setVariable ["EEM_sessVis", _svV197];
    ["AT197.privateInviteHasCode", (_c197 isEqualTo "AT197CODE") && {_o197 isEqualTo ""} && {_v197 isEqualTo "private"} && {(_p197 getOrDefault ["code", ""]) isEqualTo "AT197CODE"}, format ["code=%1 otherSession=%2 vis=%3 invite reads back code=%4", _c197, _o197, _v197, _p197 getOrDefault ["code", ""]]] call EEM_fnc_atCheck;

    // AT198 - the licence opens whole in its own window (one list line per line of LICENSE).
    ["licence"] call EEM_fnc_dockAct;
    private _d198 = findDisplay 313836;
    private _n198 = -1;
    if (!isNull _d198) then { _n198 = lbSize (_d198 displayCtrl 314275); };
    ["licenceClose"] call EEM_fnc_dockAct;
    // closeDisplay takes effect on a later frame: wait for it (up to 2 s) before judging.
    private _w198 = diag_tickTime;
    waitUntil { uiSleep 0.05; (isNull (findDisplay 313836)) || {(diag_tickTime - _w198) > 2} };
    ["AT198.licenceWindow", (_n198 > 600) && {isNull (findDisplay 313836)}, format ["window=%1 lines=%2 closed=%3", !isNull _d198, _n198, isNull (findDisplay 313836)]] call EEM_fnc_atCheck;

    // AT199 - one copy per form of the address: same PC, internet (the tunnel), IP:port from the
    // best one. Addresses are put back after.
    private _svS199 = missionNamespace getVariable ["EEM_shareUrl", ""];
    private _svM199 = missionNamespace getVariable ["EEM_menuUrl", ""];
    missionNamespace setVariable ["EEM_shareUrl", "wss://at199.trycloudflare.com"];
    missionNamespace setVariable ["EEM_menuUrl", "ws://127.0.0.1:8090"];
    private _f199 = [["form", "local"] call EEM_fnc_dockInvite, ["form", "net"] call EEM_fnc_dockInvite, ["form", "ip"] call EEM_fnc_dockInvite];
    missionNamespace setVariable ["EEM_shareUrl", _svS199];
    missionNamespace setVariable ["EEM_menuUrl", _svM199];
    ["AT199.copyForms", _f199 isEqualTo ["ws://127.0.0.1:8090", "wss://at199.trycloudflare.com", "at199.trycloudflare.com:443"], format ["local=%1 net=%2 ip=%3", _f199 select 0, _f199 select 1, _f199 select 2]] call EEM_fnc_atCheck;

    true
