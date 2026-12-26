    // Repaints the dock from addon state: header (dot, word, people, status, next step), the card
    // states and labels, which controls the state uses (the "vis" table of fn_dockGeom), the open
    // card of each page, the footer (result, progress, confirmation) and the visible page's lists,
    // then stacks the page (fn_dockFlow).
    //   [] call EEM_fnc_dockRefresh  ->  true (false when the dock is missing or hidden)
    // Runs twice a second (fn_dockInit) and after each action, so it returns early while hidden.
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { false };
    if (!(ctrlShown _g)) exitWith { false };
    ["auto"] call EEM_fnc_dockLayout;
    // Every refresh re-asserts the one visible view, so a late refresh never leaves another shown.
    if (!((missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true)) then { [] call EEM_fnc_dockView; };
    private _fold = (missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true;
    private _st = [] call EEM_fnc_dockStatus;
    if (_fold) exitWith {
        private _rl = [314030] call EEM_fnc_dockCtrl;
        if (!isNull _rl) then { _rl ctrlSetBackgroundColor (["color", _st select 2] call EEM_fnc_dockGeom); };
        true
    };
    private _on = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    // While a connect / host / join flow runs (its retries may drop and raise the socket), the
    // pages keep the connection state they showed when it started; it is read again once it ends.
    if ((uiNamespace getVariable ["EEM_dockFlow", ""]) isEqualTo "") then {
        uiNamespace setVariable ["EEM_dockOnShown", _on];
    } else {
        _on = (uiNamespace getVariable ["EEM_dockOnShown", _on]) isEqualTo true;
    };
    private _sid = call EEM_fnc_actSid;
    private _joined = (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true;
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    private _tab = missionNamespace getVariable ["EEM_dockTab", 0];
    private _cache = missionNamespace getVariable ["EEM_presenceCache", []];
    private _me = missionNamespace getVariable ["EEM_clientId", ""];
    private _state = _st select 2;
    private _word = ["dock.word.offline"] call EEM_fnc_tr;
    private _c = controlNull;
    private _t = "";
    private _rows = [];
    private _col = [];
    private _k = 0;
    private _b = false;
    private _nl = toString [10];

    if (_state == "connected") then { _word = ["dock.word.connected"] call EEM_fnc_tr; };
    if (_state == "down") then { _word = ["dock.word.down"] call EEM_fnc_tr; };
    if (_state == "session") then { _word = ["dock.word.session"] call EEM_fnc_tr; };
    if (_state == "busy") then { _word = ["dock.word.busy"] call EEM_fnc_tr; };
    if (_state == "world") then { _word = ["dock.word.world"] call EEM_fnc_tr; };
    _c = [313853] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetBackgroundColor (["color", _state] call EEM_fnc_dockGeom); };
    _c = [313854] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _word; };
    _c = [314010] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { [_c, _st select 0] call EEM_fnc_dockFit; };
    _t = _st select 1;
    // A side at 250 groups or more, close to the engine's cap of 288 (fn_groupBudget), takes
    // over the status line: past the cap, creates fail and the PCs diverge.
    private _gw = missionNamespace getVariable ["EEM_groupBudgetWarn", ""];
    if ((_gw isEqualType "") && {_gw != ""}) then {
        _k = 0;
        { if ((_x isEqualType []) && {(_x select 0) isEqualTo _gw}) then { _k = _x select 1; }; } forEach (missionNamespace getVariable ["EEM_groupBudget", []]);
        _t = ["dock.groups.warn", _gw, _k, 288] call EEM_fnc_tr;
    };
    _c = [314021] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    [] call EEM_fnc_setupHostCode;
    private _bf = uiNamespace getVariable ["EEM_branchFallback", ""];
    if ((_bf isEqualType "") && {_bf != ""}) then {
        uiNamespace setVariable ["EEM_branchFallback", ""];
        [(["dock.br.fallback", _bf] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
    };

    private _n = 0;
    { if ((_x isEqualType createHashMap) && {!((_x getOrDefault ["clientId", ""]) isEqualTo _me)}) then { _n = _n + 1; }; } forEach _cache;
    _t = ["dock.count", _n + 1] call EEM_fnc_tr;
    if (_sid == "") then { _t = ""; };
    _c = [313855] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };

    // Session page.
    private _inS = _on && {_sid != ""};
    private _host = _inS && {((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid)};
    private _csi = [false, false, false];
    if (!isNil "EEM_fnc_codeSyncInfo") then { _csi = call EEM_fnc_codeSyncInfo; };
    private _codeHost = _inS && {(_csi select 2) isEqualTo true};
    private _role = missionNamespace getVariable ["EEM_myRole", ""];
    private _roleHost = _host || {_role in ["host", "admin"]};
    private _mch = (missionNamespace getVariable ["EEM_missionChanged", ""]) in ["new", "load"];
    private _ls = [] call EEM_fnc_lastSession;
    private _canRejoin = (!_joined) && {((_ls getOrDefault ["from", ""]) in ["eden", "process"])};
    private _lt = _ls getOrDefault ["title", ""];
    if (_lt == "") then { _lt = _ls getOrDefault ["sid", ""]; };
    // One address everywhere: the server the game is on, else the one Connect would try first.
    if ((!_on) && {(uiNamespace getVariable ["EEM_dockFlow", ""]) isEqualTo ""}) then { missionNamespace setVariable ["EEM_menuUrl", ([0] call EEM_fnc_srvCandidates) select 0]; };
    private _url = missionNamespace getVariable ["EEM_menuUrl", "-"];
    if (_inS) then {
        private _lines = [];
        // The addresses moved to the Addresses card (one copy button per form); here the code or
        // the session, and what a friend outside needs.
        if ((["code", _sid] call EEM_fnc_dockInvite) != "") then {
            _lines pushBack (["dock.share.code", ["code", _sid] call EEM_fnc_dockInvite] call EEM_fnc_tr);
        } else {
            _lines pushBack (["dock.share.session", _sid] call EEM_fnc_tr);
        };
        if (_host) then {
            private _up = _url splitString ":/";
            private _port = "443";
            if ((count _up) > 0) then { if ((_up select 0) == "ws") then { _port = "80"; }; };
            if ((count _up) > 2) then { if ((parseNumber (_up select 2)) > 0) then { _port = _up select 2; }; };
            _lines pushBack (["dock.share.outside", _port] call EEM_fnc_tr);
        } else {
            if (((["vis", _sid] call EEM_fnc_dockInvite) isEqualTo "private") && {(["code", _sid] call EEM_fnc_dockInvite) == ""}) then {
                _lines pushBack (["dock.share.memberPriv"] call EEM_fnc_tr);
            } else {
                _lines pushBack (["dock.share.member"] call EEM_fnc_tr);
            };
        };
        _t = _lines joinString _nl;
    } else { _t = ""; };
    _c = [313880] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    // Public or private: the session's (lobby.state, fn_dockTap) and the pick for the next one.
    _t = profileNamespace getVariable ["EEM_hostVisibility", "public"];
    if (!(_t isEqualTo "private")) then { _t = "public"; };
    {
        _c = [_x select 0] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText ((["( ) ", "(o) "] select ((_x select 1) isEqualTo _t)) + ([_x select 2] call EEM_fnc_tr)); };
    } forEach [[314262, "public", "dock.vis.pub"], [314263, "private", "dock.vis.priv"]];
    _c = [314264] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([(["dock.vis.notePub", "dock.vis.notePriv"] select (_t isEqualTo "private"))] call EEM_fnc_tr); };
    _t = ["vis", _sid] call EEM_fnc_dockInvite;
    _c = [314265] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([(["dock.vis.statePub", "dock.vis.statePriv"] select (_t isEqualTo "private"))] call EEM_fnc_tr); };
    _c = [314266] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([(["dock.vis.makePriv", "dock.vis.makePub"] select (_t isEqualTo "private"))] call EEM_fnc_tr); };
    // Addresses card: its state line names the address a friend most likely needs.
    _c = [314274] call EEM_fnc_dockCtrl;
    if (!isNull _c) then {
        _t = ["form", "net"] call EEM_fnc_dockInvite;
        if (_t == "") then { _t = ["form", "lan"] call EEM_fnc_dockInvite; };
        if (_t == "") then { _t = ["form", "local"] call EEM_fnc_dockInvite; };
        if (_t == "") then { _c ctrlSetText (["dock.share.noAddr"] call EEM_fnc_tr); } else { _c ctrlSetText (["dock.share.addr", _t] call EEM_fnc_tr); };
    };
    _c = [314272] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.copy.note"] call EEM_fnc_tr); };
    _c = [314015] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.share.friendShort", worldName] call EEM_fnc_tr); _c ctrlSetTooltip (["dock.share.friend", worldName] call EEM_fnc_tr); };
    _c = [314017] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.howto", _nl] call EEM_fnc_tr); };

    private _hm = profileNamespace getVariable ["EEM_hostingMode", "lan"];
    if (!(_hm in ["lan", "tunnel", "shared"])) then { _hm = "lan"; };
    private _hv = ["view", uiNamespace getVariable ["EEM_hosting", createHashMap], _hm] call EEM_fnc_hostingState;
    _c = [314066] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([(["dock.hostCard.lan", "dock.hostCard.tunnel", "dock.hostCard.shared"] select (["lan", "tunnel", "shared"] find _hm))] call EEM_fnc_tr); };
    {
        _c = [_x select 0] call EEM_fnc_dockCtrl;
        _t = "( ) ";
        if ((_x select 1) == _hm) then { _t = "(o) "; };
        if (!isNull _c) then { _c ctrlSetText (_t + ([_x select 2] call EEM_fnc_tr)); };
    } forEach [[314123, "lan", "dock.hs.mode.lan"], [314124, "tunnel", "dock.hs.mode.tunnel"], [314125, "shared", "dock.hs.mode.shared"]];
    _c = [314061] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (_hv getOrDefault ["line", ""]); };
    _c = [314064] call EEM_fnc_dockCtrl;
    if (!isNull _c) then {
        _c ctrlSetText (_hv getOrDefault ["srvLabel", ""]);
        _c ctrlEnable ((_hv getOrDefault ["srvEnable", false]) isEqualTo true);
    };
    _c = [314065] call EEM_fnc_dockCtrl;
    if (!isNull _c) then {
        _c ctrlSetText (_hv getOrDefault ["tunLabel", ""]);
        _c ctrlEnable ((_hv getOrDefault ["tunEnable", false]) isEqualTo true);
    };
    _t = ["dock.joinCard"] call EEM_fnc_tr;
    if (_canRejoin) then { _t = ["dock.joinCard.last", _lt] call EEM_fnc_tr; };
    _c = [314135] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _c = [314139] call EEM_fnc_dockCtrl;
    _t = ["dock.addr.badShort"] call EEM_fnc_tr;
    if ([_url] call EEM_fnc_urlValid) then { _t = [(["dock.addr.okOff"] call EEM_fnc_tr), (["dock.addr.okOn"] call EEM_fnc_tr)] select _on; };
    if (!isNull _c) then { _c ctrlSetText (["dock.publicCard", _url, _t] call EEM_fnc_tr); };
    _t = ["dock.inviteCard.member"] call EEM_fnc_tr;
    if (_host) then { _t = ["dock.inviteCard.host", missionNamespace getVariable ["EEM_joinCode", "?"]] call EEM_fnc_tr; };
    _c = [314138] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    // Code card: the session shares scripts (server flag) and this PC runs them only if it accepted
    // (fn_codeConsent). The host's switch shares; a member's switch accepts or keeps them off here.
    private _ai = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    private _aiS = (missionNamespace getVariable ["EEM_allowInitServer", false]) isEqualTo true;
    _t = ["dock.code.unknown"] call EEM_fnc_tr;
    if ((missionNamespace getVariable ["EEM_allowInitKnown", false]) isEqualTo true) then { _t = [(["dock.code.off"] call EEM_fnc_tr), (["dock.code.on"] call EEM_fnc_tr)] select _ai; };
    if (_aiS && {!_ai}) then { _t = ["dock.code.keptOff"] call EEM_fnc_tr; };
    _c = [314141] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _c = [314142] call EEM_fnc_dockCtrl;
    if (!isNull _c) then {
        if (_codeHost) then { _c ctrlSetText (["dock.code.toggle", _aiS] call EEM_fnc_dockToggle); } else { _c ctrlSetText (["dock.code.accept", (["get"] call EEM_fnc_codeConsent)] call EEM_fnc_dockToggle); };
    };
    if (_inS) then { ["ask"] call EEM_fnc_codeConsent; };
    _c = [314143] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([(["dock.code.helpMember"] call EEM_fnc_tr), (["dock.code.helpHost"] call EEM_fnc_tr)] select _codeHost); };
    _t = ["dock.connect"] call EEM_fnc_tr;
    if (_canRejoin) then { _t = ["dock.rejoin"] call EEM_fnc_tr; };
    _c = [313881] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; _c ctrlEnable ((!_on) || _canRejoin); };
    _b = ((uiNamespace getVariable ["EEM_dockFlow", ""]) == "");
    _c = [313883] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _b; };
    if ((!isNull _c) && {!_inS} && {(uiNamespace getVariable ["EEM_hostGoneFocus", false]) isEqualTo true}) then {
        ctrlSetFocus _c;
        uiNamespace setVariable ["EEM_hostGoneFocus", false];
        diag_log "[EEM] dockRefresh: Start hosting focused after the host left";
    };
    _c = [313884] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _b; };
    _c = [313882] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _on; };

    // Wrong-terrain banner (detached, refused or warned).
    private _det = (missionNamespace getVariable ["EEM_detached", false]) isEqualTo true;
    private _ref = missionNamespace getVariable ["EEM_worldRefusal", createHashMap];
    private _hasRef = false;
    if (_ref isEqualType createHashMap) then { _hasRef = (count _ref) > 0; };
    private _wl = "";
    if (_hasRef) then { _wl = _ref getOrDefault ["world", ""]; };
    if (_det) then { _wl = missionNamespace getVariable ["EEM_detachedWorld", ""]; };
    private _warn = missionNamespace getVariable ["EEM_worldWarn", createHashMap];
    private _hasWarn = false;
    if (_warn isEqualType createHashMap) then { _hasWarn = (count _warn) > 0; };
    if (_hasWarn) then { _wl = _warn getOrDefault ["world", "?"]; };
    private _showSw = _det || _hasRef || _hasWarn;
    private _ban = _det || _hasWarn;
    _c = [313964] call EEM_fnc_dockCtrl;
    if ((!isNull _c) && {_ban}) then { _c ctrlSetText (_st select 0); };
    _t = ["dock.switchTo", _wl] call EEM_fnc_tr;
    if ((count _t) > 24) then { _t = ["eden.EEM_SessSwitch"] call EEM_fnc_tr; };
    _c = [313966] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };

    // Work page.
    private _pend = missionNamespace getVariable ["EEM_dockPending", []];
    private _hasPend = ((count _pend) == 2);
    // Server words to dock words: `theirs` (the copy being merged) reads as mine, `ours` (the
    // target) as theirs. Same flip as the conflict rows further down.
    private _side = { [(["dock.merge.theirs"] call EEM_fnc_tr), (["dock.merge.mine"] call EEM_fnc_tr)] select (_this == "theirs") };
    _c = [314146] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.merge.state", missionNamespace getVariable ["EEM_dockMergeCount", 0]] call EEM_fnc_tr); };
    _t = uiNamespace getVariable ["EEM_dockMergeText", ""];
    if (_t == "") then { _t = ["dock.br.help"] call EEM_fnc_tr; };
    if (_hasPend) then { _t = _t + _nl + (["dock.merge.how"] call EEM_fnc_tr); };
    _c = [313903] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _c = [313897] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.merge.keep", "theirs" call _side] call EEM_fnc_tr); _c ctrlEnable _hasPend; };
    _c = [313896] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.merge.keep", "ours" call _side] call EEM_fnc_tr); _c ctrlEnable _hasPend; };
    private _snaps = missionNamespace getVariable ["EEM_snapshots", []];
    _t = ["dock.versions.none"] call EEM_fnc_tr;
    _k = [];
    if ((count _snaps) > 0) then { _k = _snaps select ((count _snaps) - 1); };
    if ((_k isEqualType []) && {(count _k) >= 2}) then { _t = ["dock.versions.state", count _snaps, format ["#%1 %2", _k select 0, _k select 1]] call EEM_fnc_tr; };
    _c = [314148] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _c = [313893] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.br.state", _cur, count (missionNamespace getVariable ["EEM_branches", []])] call EEM_fnc_tr); };
    private _mf = [] call EEM_fnc_mfileDockLine;
    _c = [313978] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _mf; };
    private _mff = (missionNamespace getVariable ["EEM_mfStatus", ""]) splitString "|";
    private _mfc = ((count _mff) >= 10) && {(_mff select 3) != "0"};
    _c = [314012] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable is3DEN; };
    // Save line: read again every 2 s (fn_saveState walks the profile records).
    private _ss = uiNamespace getVariable ["EEM_saveState", createHashMap];
    if ((!(_ss isEqualType createHashMap)) || {(diag_tickTime - (uiNamespace getVariable ["EEM_dockSaveStateAt", -100])) > 2}) then {
        _ss = call EEM_fnc_saveState;
        uiNamespace setVariable ["EEM_dockSaveStateAt", diag_tickTime];
    };
    private _sn = _ss getOrDefault ["saveName", missionName];
    private _sst = _ss getOrDefault ["status", "never"];
    _t = ["dock.save.never"] call EEM_fnc_tr;
    if (_sst == "saved") then { _t = ["dock.save.saved", _sn] call EEM_fnc_tr; };
    if (_sst == "unsaved") then { _t = ["dock.save.unsaved", _sn] call EEM_fnc_tr; };
    _c = [314069] call EEM_fnc_dockCtrl;
    if (!isNull _c) then {
        [_c, _t] call EEM_fnc_dockFit;
        _k = "";
        if (((count _sn) > 4) && {((_sn select [(count _sn) - 4]) isEqualTo "_eem")}) then { _k = ["dock.save.eemTip", _sn, _sn select [0, (count _sn) - 4]] call EEM_fnc_tr; };
        _c ctrlSetTooltip _k;
    };
    private _safe = [] call EEM_fnc_safetyRestore;
    if (!(_safe isEqualType [])) then { _safe = []; };
    _c = [314071] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([(["dock.safety.count", count _safe] call EEM_fnc_tr), (["dock.safety.none"] call EEM_fnc_tr)] select ((count _safe) == 0)); };
    private _q = count (missionNamespace getVariable ["EEM_applyQueue", []]);
    private _sy = ["dock.sync.ok"] call EEM_fnc_tr;
    if (_q > 0) then { _sy = ["dock.sync.busy", _q] call EEM_fnc_tr; };
    private _otx = missionNamespace getVariable ["EEM_lastOpTx", []];
    _t = ["dock.sync.lineNone", _sy] call EEM_fnc_tr;
    if ((_otx isEqualType []) && {(count _otx) >= 3}) then { _t = ["dock.sync.line", _sy, round (diag_tickTime - (_otx select 0))] call EEM_fnc_tr; };
    _c = [314037] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };

    // Settings page.
    {
        _c = [_x select 0] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText ([_x select 1, _x select 2] call EEM_fnc_dockToggle); };
    } forEach [
        [313912, "dock.set.peers", missionNamespace getVariable ["EEM_showPeers", true]],
        [313913, "dock.set.active", missionNamespace getVariable ["EEM_presenceActiveOnly", false]],
        [313914, "dock.set.toasts", missionNamespace getVariable ["EEM_toasts", true]],
        [314214, "dock.set.unsynced", (profileNamespace getVariable ["EEM_unsyncedNotify", true]) isEqualTo true],
        [313976, "dock.set.mapMem", missionNamespace getVariable ["EEM_mapMembers", true]],
        [313977, "dock.set.pingSnd", missionNamespace getVariable ["EEM_pingSound", true]],
        [313968, "dock.set.edenStart", profileNamespace getVariable ["EEM_openEdenAtStart", false]]
    ];
    // Editor preferences card: the waiting offer with each change (old -> new), the newest backup.
    private _epP = uiNamespace getVariable ["EEM_eprefPending", []];
    if (!(_epP isEqualType [])) then { _epP = []; };
    private _epOff = (count _epP) >= 4;
    private _epB = profileNamespace getVariable ["EEM_eprefBackups", []];
    if (!(_epB isEqualType [])) then { _epB = []; };
    private _epBak = (count _epB) > 0;
    private _epItems = call EEM_fnc_eprefItems;
    private _epVal = { if (_this isEqualType true) exitWith { [(["eprefs.off"] call EEM_fnc_tr), (["eprefs.on"] call EEM_fnc_tr)] select _this }; str _this };
    _t = ["eprefs.state.none"] call EEM_fnc_tr;
    if (_epBak) then { _t = ["eprefs.state.bak", ((_epB select 0) param [0, "?"]), ((_epB select 0) param [1, "?"])] call EEM_fnc_tr; };
    if (_epOff) then { _t = ["eprefs.state.offer", (_epP select 1)] call EEM_fnc_tr; };
    _c = [314291] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    if (_epOff) then {
        _c = [314292] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText (["eprefs.offerHead", (_epP select 1)] call EEM_fnc_tr); };
        // One row per change, worked out against this PC's values now (fn_eprefDiff), so the list is
        // what Accept would write. A switch reads on / off, a number as it is.
        _c = [314299] call EEM_fnc_dockCtrl;
        if (!isNull _c) then {
            private _lines = [];
            {
                private _row = _x;
                private _ix = _epItems findIf { (_x select 0) isEqualTo (_row select 0) };
                private _lb = (_row select 0);
                private _tog = false;
                if (_ix >= 0) then { _lb = [((_epItems select _ix) select 3)] call EEM_fnc_tr; _tog = ((_epItems select _ix) select 1) == "toggle"; };
                private _o = (_row select 1);
                private _n = (_row select 2);
                if (_tog) then { _o = _o > 0; _n = _n > 0; };
                _lines pushBack (["eprefs.row", _lb, (_o call _epVal), (_n call _epVal)] call EEM_fnc_tr);
            } forEach ([call EEM_fnc_eprefRead, (_epP select 2)] call EEM_fnc_eprefDiff);
            // Refilled only when the rows change: clearing a list on every refresh makes it blink (4.32).
            if ((!(_lines isEqualTo (uiNamespace getVariable ["EEM_eprefLbLast", []]))) || {(lbSize _c) != (count _lines)}) then {
                uiNamespace setVariable ["EEM_eprefLbLast", _lines];
                lbClear _c;
                { _c lbAdd _x; } forEach _lines;
            };
        };
    };
    _c = [314298] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["eprefs.mute", (profileNamespace getVariable ["EEM_eprefOffersOff", false]) isEqualTo true] call EEM_fnc_dockToggle); };
    _c = [314020] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["setup"] call EEM_fnc_localCopyText); };
    ["paint"] call EEM_fnc_keysDock;
    _k = profileNamespace getVariable ["EEM_autoSaveMin", 0];
    _t = ["dock.auto.off"] call EEM_fnc_tr;
    if (_k in [5, 10, 30]) then { _t = ["dock.auto.min", _k] call EEM_fnc_tr; };
    _c = [313908] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "dock.side.left";
    if ((missionNamespace getVariable ["EEM_dockSide", "left"]) isEqualTo "right") then { _t = "dock.side.right"; };
    _c = [313915] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.side", [_t] call EEM_fnc_tr] call EEM_fnc_tr); };
    _c = [314018] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([] call EEM_fnc_langLabel); };
    private _wk = profileNamespace getVariable ["EEM_dockWidth", "normal"];
    if (!(_wk in ["compact", "normal", "wide"])) then { _wk = "normal"; };
    _c = [314160] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (format ["%1, %2", call EEM_fnc_myName, [] call EEM_fnc_langLabel]); };
    _c = [314161] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (format ["%1, %2", [(["eden.EEM_SetW0", "eden.EEM_SetW1", "eden.EEM_SetW2"] select (["compact", "normal", "wide"] find _wk))] call EEM_fnc_tr, [_t] call EEM_fnc_tr]); };
    _c = [314162] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _url; };
    _c = [314164] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["setup"] call EEM_fnc_localCopyText); };
    {
        _c = [_x select 0] call EEM_fnc_dockCtrl;
        if (!isNull _c) then {
            if ((_x select 1) isEqualTo _wk) then { _c ctrlSetTextColor (["color", "footOn"] call EEM_fnc_dockGeom); } else { _c ctrlSetTextColor (["color", "footOff"] call EEM_fnc_dockGeom); };
        };
    } forEach [[314130, "compact"], [314131, "normal"], [314132, "wide"]];

    // "Saved" only once OnMissionSave confirmed it (fn_localCopySaved records the time).
    private _sv = uiNamespace getVariable ["EEM_dockSaving", -1];
    if ((_sv isEqualType 0) && {_sv >= 0}) then {
        _k = (call EEM_fnc_localCopyState) getOrDefault ["savedAt", -1];
        if ((_k isEqualType 0) && {_k >= _sv}) then {
            uiNamespace setVariable ["EEM_dockSaving", -1];
            [(["dock.mission.where", missionName, worldName] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        };
        if ((diag_tickTime - _sv) > 120) then { uiNamespace setVariable ["EEM_dockSaving", -1]; };
    };

    // Mod compatibility (page 5): mods with an EEM addon first, then by name; four rows, the
    // rest is counted. uiNamespace EEM_dockAddonRows is the order fn_dockAct "addonToggle" reads.
    private _adN = 0;
    if (_tab == 5) then {
        // "allowed" follows the host's policy: rebuild the rows when it changes.
        if (!((missionNamespace getVariable ["EEM_compatCode", "reviewed"]) isEqualTo (uiNamespace getVariable ["EEM_dockAdPol", ""]))) then {
            uiNamespace setVariable ["EEM_dockAdPol", missionNamespace getVariable ["EEM_compatCode", "reviewed"]];
            call EEM_fnc_compatList;
        };
        private _mods = uiNamespace getVariable ["EEM_compatMods", []];
        if (!(_mods isEqualType [])) then { _mods = []; };
        private _srt = [];
        {
            if (_x isEqualType createHashMap) then { _srt pushBack [[1, 0] select ((_x getOrDefault ["id", ""]) != ""), toLower (_x getOrDefault ["name", ""]), _forEachIndex]; };
        } forEach _mods;
        _srt sort true;
        private _shown = _srt apply { _mods select (_x select 2) };
        uiNamespace setVariable ["EEM_dockAddonRows", _shown];
        _adN = count _shown;
        for "_i" from 0 to 3 do {
            if (_i < _adN) then {
                private _m = _shown select _i;
                private _has = (_m getOrDefault ["id", ""]) != "";
                private _en = (_m getOrDefault ["enabled", true]) isEqualTo true;
                private _nm = _m getOrDefault ["name", ""];
                if (_nm == "") then { _nm = _m getOrDefault ["addon", "?"]; };
                _t = _nm;
                if ((_m getOrDefault ["version", ""]) != "") then { _t = _t + "  " + (_m getOrDefault ["version", ""]); };
                if (_has) then { _t = _t + "  - " + ([(["dock.ad.community"] call EEM_fnc_tr), (["dock.ad.official"] call EEM_fnc_tr)] select ((_m getOrDefault ["official", false]) isEqualTo true)); };
                _c = [314081 + _i] call EEM_fnc_dockCtrl;
                if (!isNull _c) then { [_c, _t] call EEM_fnc_dockFit; _c ctrlEnable _has; };
                _c = [314208 + _i] call EEM_fnc_dockCtrl;
                if (!isNull _c) then { _c ctrlEnable _has; };
                if ((!isNull _c) && {!((cbChecked _c) isEqualTo (_has && _en))}) then { _c cbSetChecked (_has && _en); };
                _t = ["dock.ad.auto"] call EEM_fnc_tr;
                if ((_m getOrDefault ["status", ""]) == "unsupported") then { _t = ["dock.ad.unsupported"] call EEM_fnc_tr; };
                if (_has && {_en}) then { _t = ["dock.ad.on"] call EEM_fnc_tr; };
                if (_has && {_en} && {!((_m getOrDefault ["allowed", true]) isEqualTo true)}) then { _t = ["dock.ad.blocked"] call EEM_fnc_tr; };
                if (_has && {!_en}) then { _t = ["dock.ad.off"] call EEM_fnc_tr; };
                _c = [314085 + _i] call EEM_fnc_dockCtrl;
                if (!isNull _c) then { [_c, _t] call EEM_fnc_dockFit; };
            };
        };
        _c = [314090] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText (["dock.ad.more", (_adN - 4) max 0] call EEM_fnc_tr); };
        private _pol = missionNamespace getVariable ["EEM_compatCode", "reviewed"];
        if (!(_pol in ["off", "reviewed", "all"])) then { _pol = "reviewed"; };
        {
            _c = [_x select 0] call EEM_fnc_dockCtrl;
            if (!isNull _c) then {
                if ((_x select 1) isEqualTo _pol) then { _c ctrlSetTextColor (["color", "footOn"] call EEM_fnc_dockGeom); } else { _c ctrlSetTextColor (["color", "footOff"] call EEM_fnc_dockGeom); };
            };
        } forEach [[314092, "off"], [314093, "reviewed"], [314094, "all"]];
        _c = [314097] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText (["dock.ad.polNow", [(["eden.EEM_AdPolOff", "eden.EEM_AdPolRev", "eden.EEM_AdPolAll"] select (["off", "reviewed", "all"] find _pol))] call EEM_fnc_tr] call EEM_fnc_tr); };
        _c = [314096] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { [_c, (["dock.ad.diag"] call EEM_fnc_tr)] call EEM_fnc_dockFit; };
        _b = (missionNamespace getVariable ["EEM_compatDiag", false]) isEqualTo true;
        _c = [314212] call EEM_fnc_dockCtrl;
        if ((!isNull _c) && {!((cbChecked _c) isEqualTo _b)}) then { _c cbSetChecked _b; };
    };

    // Import session (Work page, fn_sessImport): the exports folder's files while picking, then
    // what the chosen file holds and what the import would do here.
    private _imSt = uiNamespace getVariable ["EEM_imp", createHashMap];
    if (!(_imSt isEqualType createHashMap)) then { _imSt = createHashMap; };
    private _imStage = _imSt getOrDefault ["stage", ""];
    private _imRows = [];
    {
        if (_x isEqualType createHashMap) then {
            _imRows pushBack [format ["%1  (%2 KB, %3)", _x getOrDefault ["name", "?"], round ((_x getOrDefault ["bytes", 0]) / 1024), _x getOrDefault ["at", ""]], [], (_x getOrDefault ["name", ""]), 0];
        };
    } forEach (_imSt getOrDefault ["files", []]);
    [314283, _imRows] call EEM_fnc_dockLists;
    _c = [314286] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (_imSt getOrDefault ["text", ""]); _c ctrlSetTooltip (_imSt getOrDefault ["text", ""]); };
    private _imCan = ((_imSt getOrDefault ["plan", createHashMap]) getOrDefault ["canOpen", false]) isEqualTo true;
    // "Replace this session": the host or an admin, in a session, on a server that takes the file
    // over the socket. The toggle beside it says what the new session will be.
    private _imSwap = (_imStage == "ready") && {_inS} && {_roleHost} && {["sock"] call EEM_fnc_sessImport};
    _c = [313923] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([(["imp.visPriv", "imp.visPub"] select ((_imSt getOrDefault ["vis", "private"]) isEqualTo "public"))] call EEM_fnc_tr); };

    // Not shared (page 6): the entry's count on Work, the rows (fn_unsyncedList) and the
    // selected row's reason, what to do and action. Rows are keyed by lbData; a header row and the
    // "Standing" rows (side info) come after the changes.
    private _unN = uiNamespace getVariable ["EEM_unsyncedCount", 0];
    if (!(_unN isEqualType 0)) then { _unN = 0; };
    private _unRows = 0;
    private _unSel = false;
    private _unAct = false;
    private _unDis = false;
    _c = [314213] call EEM_fnc_dockCtrl;
    if (!isNull _c) then {
        if (_unN > 0) then { _c ctrlSetText (["dock.un.entry", _unN] call EEM_fnc_tr); _c ctrlSetTextColor (["color", "note1"] call EEM_fnc_dockGeom); };
        if (_unN <= 0) then { _c ctrlSetText (["eden.EEM_WorkUnsynced"] call EEM_fnc_tr); _c ctrlSetTextColor (["color", "footOn"] call EEM_fnc_dockGeom); };
    };
    if (_tab == 6) then {
        private _list = [] call EEM_fnc_unsyncedList;
        if (!(_list isEqualType [])) then { _list = []; };
        uiNamespace setVariable ["EEM_dockUnRows", _list];
        _unRows = count _list;
        // One line per row: what and attribute, the mod as a tag, the count when it changed again.
        private _unLine = {
            params ["_u"];
            private _ln = _u getOrDefault ["what", ""];
            private _pr = _u getOrDefault ["prop", ""];
            if ((_pr isEqualType "") && {_pr != ""}) then { _ln = _ln + " · " + _pr; };
            private _md = _u getOrDefault ["mod", ""];
            if ((_md isEqualType "") && {_md != ""}) then { _ln = _ln + "  [" + _md + "]"; };
            private _nn = _u getOrDefault ["count", 1];
            if ((_nn isEqualType 0) && {_nn > 1} && {(_u getOrDefault ["side", ""]) != "info"}) then { _ln = _ln + format ["  x%1", _nn]; };
            _ln
        };
        _rows = [];
        private _info = _list select { (_x getOrDefault ["side", ""]) == "info" };
        {
            if ((_x getOrDefault ["side", ""]) != "info") then { _rows pushBack [[_x] call _unLine, [], _x getOrDefault ["key", ""], 0]; };
        } forEach _list;
        if ((count _info) > 0) then { _rows pushBack [["dock.un.standing"] call EEM_fnc_tr, ["color", "off"] call EEM_fnc_dockGeom, "", -1]; };
        { _rows pushBack [[_x] call _unLine, ["color", "tabOff"] call EEM_fnc_dockGeom, _x getOrDefault ["key", ""], 0]; } forEach _info;
        [314218, _rows] call EEM_fnc_dockLists;
        _k = [314218] call EEM_fnc_dockSel;
        private _row = createHashMap;
        { if ((_x getOrDefault ["key", ""]) isEqualTo _k) then { _row = _x; }; } forEach _list;
        _unSel = (_k != "") && {(count _row) > 0};
        _unDis = _unSel && {(_row getOrDefault ["side", ""]) != "info"};
        _t = "";
        if (_unSel) then { _t = _row getOrDefault ["why", ""]; };
        _c = [314219] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText _t; };
        _t = "";
        if (_unSel) then { _t = _row getOrDefault ["todo", ""]; };
        _c = [314220] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText _t; };
        _t = "";
        if (_unSel) then { _t = _row getOrDefault ["action", ""]; };
        _k = ["codeOn", "installMod", "addonOn", "authorDocs", "follow"] find _t;
        _unAct = _k >= 0;
        _c = [314221] call EEM_fnc_dockCtrl;
        if ((!isNull _c) && {_unAct}) then { [_c, ([(["dock.un.act.codeOn", "dock.un.act.installMod", "dock.un.act.addonOn", "dock.un.act.authorDocs", "dock.un.act.follow"] select _k)] call EEM_fnc_tr)] call EEM_fnc_dockFit; };
    };

    // Problem report (page 7): the options the backend offers (fn_report "caps"), their boxes,
    // and the state of the last report ([state, path, message]).
    private _rep = ["state"] call EEM_fnc_report;
    if (!(_rep isEqualType []) || {(count _rep) < 3}) then { _rep = ["", "", ""]; };
    private _caps = ["caps"] call EEM_fnc_report;
    if (!(_caps isEqualType [])) then { _caps = []; };
    private _ro = uiNamespace getVariable ["EEM_reportOpts", createHashMap];
    {
        _c = [_x select 1] call EEM_fnc_dockCtrl;
        _b = ((_x select 0) in _caps) && {(_ro getOrDefault [(_x select 0), false]) isEqualTo true};
        if ((!isNull _c) && {!((cbChecked _c) isEqualTo _b)}) then { _c cbSetChecked _b; };
    } forEach [["dumps", 314228], ["mission", 314230], ["perf", 314232]];
    // While a performance capture runs first, its time left; else the backend's message.
    _t = _rep select 2;
    if (((_rep select 0) == "busy") && {!isNil "EEM_fnc_perfCapture"}) then {
        private _pc = ["status"] call EEM_fnc_perfCapture;
        if ((_pc isEqualType []) && {(count _pc) > 1} && {(_pc select 0) isEqualTo true}) then { _t = ["dock.rep.busyPerf", round (_pc select 1)] call EEM_fnc_tr; };
    };
    _c = [314235] call EEM_fnc_dockCtrl;
    if (!isNull _c) then {
        _c ctrlSetText _t;
        _c ctrlSetTextColor (["color", ["note0", "note2"] select ((_rep select 0) == "error")] call EEM_fnc_dockGeom);
    };
    // What the zip would hold (fn_report "plan"), read again when the options or the state change,
    // or after 10 s, and only while the page is open and nothing is being created.
    private _plan = uiNamespace getVariable ["EEM_dockRepPlan", ["", 0, ""]];
    if (!(_plan isEqualType []) || {(count _plan) < 3}) then { _plan = ["", 0, ""]; };
    private _pk = str [_ro, _rep select 0, _rep select 1];
    if ((_tab == 7) && {(_rep select 0) != "busy"} && {((_plan select 0) != _pk) || {(diag_tickTime - (_plan select 1)) > 10}}) then {
        private _pr = ["plan", _ro] call EEM_fnc_report;
        if (!(_pr isEqualType [])) then { _pr = []; };
        private _nIn = 0;
        private _tot = 0;
        private _out = [];
        {
            if ((_x isEqualType []) && {(count _x) > 3}) then {
                if ((_x select 3) isEqualTo true) then {
                    _nIn = _nIn + 1;
                    if ((_x select 1) isEqualType 0) then { _tot = _tot + (_x select 1); };
                } else {
                    _out pushBack format ["%1 (%2)", (((_x select 0) splitString "\/") + [""]) select (((count ((_x select 0) splitString "\/")) - 1) max 0), _x select 2];
                };
            };
        } forEach _pr;
        private _sz = "";
        if (_tot < 1048576) then {
            _sz = ["dock.rep.kb", (ceil (_tot / 1024)) max 1] call EEM_fnc_tr;
        } else {
            _sz = (_tot / 1048576) toFixed 1;
            if ((missionNamespace getVariable ["EEM_lang", "en"]) == "fr") then { _sz = _sz regexReplace ["\.", ","]; };
            _sz = ["dock.rep.mb", _sz] call EEM_fnc_tr;
        };
        private _pt = ["dock.rep.planNone"] call EEM_fnc_tr;
        if ((count _pr) > 0) then {
            _pt = ["dock.rep.plan", _nIn, _sz] call EEM_fnc_tr;
            if ((count _out) > 3) then { _out = (_out select [0, 3]) + [toString [8230]]; };
            if ((count _out) > 0) then { _pt = _pt + " " + (["dock.rep.planSkip", _out joinString ", "] call EEM_fnc_tr); };
        };
        _plan = [_pk, diag_tickTime, _pt];
        uiNamespace setVariable ["EEM_dockRepPlan", _plan];
    };
    _c = [314242] call EEM_fnc_dockCtrl;
    if ((!isNull _c) && {(ctrlText _c) != (_plan select 2)}) then { _c ctrlSetText (_plan select 2); };
    // Settings > Command line: the debug switch shows the real state (fn_diagCmd keeps it).
    _b = (uiNamespace getVariable ["EEM_logDebug", false]) isEqualTo true;
    _c = [314245] call EEM_fnc_dockCtrl;
    if ((!isNull _c) && {!((cbChecked _c) isEqualTo _b)}) then { _c cbSetChecked _b; };

    // Footer: confirmation, busy state and the result line.
    private _cf = uiNamespace getVariable ["EEM_dockConfirm", []];
    if ((_cf isEqualType []) && {(count _cf) >= 4} && {(diag_tickTime - (_cf select 2)) >= 60}) then {
        if (((_cf select 0) == "restoreShrinkGo") && {!isNil "EEM_fnc_restoreConfirm"}) then { ["no"] call EEM_fnc_restoreConfirm; };
        diag_log text format ["[EEM] dockRefresh: confirmation %1 expired", _cf select 0];
        _cf = [];
        uiNamespace setVariable ["EEM_dockConfirm", []];
    };
    private _rc = uiNamespace getVariable ["EEM_restoreConfirm", []];
    if ((_rc isEqualType []) && {(count _rc) >= 3} && {!((_cf isEqualType []) && {(count _cf) >= 4} && {(_cf select 0) == "restoreShrinkGo"})}) then {
        _cf = ["restoreShrinkGo", "", diag_tickTime, (["dock.confirm.shrink", _rc select 0, _rc select 1, _rc select 2] call EEM_fnc_tr)];
        uiNamespace setVariable ["EEM_dockConfirm", _cf];
    };
    private _conf = (_cf isEqualType []) && {(count _cf) >= 4} && {(diag_tickTime - (_cf select 2)) < 60};
    if (_conf) then {
        _c = [314104] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText (_cf select 3); };
        // The scripts question answers Accept / Keep off, every other one Confirm / Cancel.
        _b = (_cf select 0) isEqualTo "codeAcceptGo";
        _c = [314105] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText ([(["eden.EEM_ConfirmYes"] call EEM_fnc_tr), (["dock.code.btnAccept"] call EEM_fnc_tr)] select _b); };
        _c = [314106] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText ([(["eden.EEM_ConfirmNo"] call EEM_fnc_tr), (["dock.code.btnKeepOff"] call EEM_fnc_tr)] select _b); };
    };
    private _bz = uiNamespace getVariable ["EEM_dockBusy", []];
    private _busy = (_bz isEqualType []) && {(count _bz) == 2} && {(diag_tickTime - (_bz select 1)) < 15};
    _c = [313932] call EEM_fnc_dockCtrl;
    if (!isNull _c) then {
        _c ctrlSetText (uiNamespace getVariable ["EEM_dockNoteText", ""]);
        _k = uiNamespace getVariable ["EEM_dockNoteType", 0];
        if (!(_k in [0, 1, 2])) then { _k = 0; };
        _c ctrlSetTextColor (["color", ["note0", "note1", "note2"] select _k] call EEM_fnc_dockGeom);
    };

    // People page, host and admins: the detail of the selected member and the console pass card.
    private _pplInfo = "";
    if (_inS && {_roleHost} && {_tab == 1}) then {
        _k = [313890] call EEM_fnc_dockSel;
        if ((_k isEqualType "") && {_k != ""} && {(_k find "ban:") != 0}) then { _pplInfo = ["detail", _k] call EEM_fnc_people; };
    };
    private _cpass = ["can"] call EEM_fnc_consolePass;
    // Who may come in (fn_allow): the card for host and admins, one line for everyone else. The
    // switches say what the server last said (lobby.state, allow.state), never the click.
    private _alw = _inS && {["can"] call EEM_fnc_allow};
    private _alwLock = _alw && {["feat", "lock"] call EEM_fnc_allow};
    private _alwList = _alw && {["feat", "allowList"] call EEM_fnc_allow};
    // Versions card: what this member may do with one (fn_restoreRight).
    private _noRest = "";
    if (_inS) then { _noRest = ["note"] call EEM_fnc_restoreRight; };
    _c = [313906] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable (_noRest == ""); };
    _c = [314341] call EEM_fnc_dockCtrl;
    if ((!isNull _c) && {_noRest != ""}) then { _c ctrlSetText (["dock.versions.hostOnly"] call EEM_fnc_tr); };
    _c = [314340] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.versions.editors", (["on"] call EEM_fnc_restoreRight)] call EEM_fnc_dockToggle); };
    private _alwMem = "";
    if (_inS) then { _alwMem = ["member"] call EEM_fnc_allow; };
    if (_alw) then {
        _k = ["gates"] call EEM_fnc_allow;
        _c = [314331] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText (["dock.allow.lock", _k select 0] call EEM_fnc_dockToggle); };
        _c = [314332] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText (["dock.allow.list", _k select 1] call EEM_fnc_dockToggle); };
        _c = [314330] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText (["badge"] call EEM_fnc_allow); };
        _t = ["info"] call EEM_fnc_allow;
        _c = [314333] call EEM_fnc_dockCtrl;
        if ((!isNull _c) && {(ctrlText _c) != _t}) then { _c ctrlSetText _t; };
        if (_tab == 1) then { [314334, ["rows"] call EEM_fnc_allow] call EEM_fnc_dockLists; };
        // The list is asked while the card is open (fn_allow "tick": once a minute at most).
        if ((_tab == 1) && {((uiNamespace getVariable ["EEM_dockCards", createHashMap]) getOrDefault [313871, ""]) isEqualTo "allow"}) then { ["tick"] call EEM_fnc_allow; };
    };
    _c = [314339] call EEM_fnc_dockCtrl;
    if ((!isNull _c) && {(ctrlText _c) != _alwMem}) then { _c ctrlSetText _alwMem; };
    _c = [314308] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.cpass.state"] call EEM_fnc_tr); };
    private _flags = createHashMapFromArray [
        ["inS", _inS], ["on", _on], ["host", _host], ["codeHost", _codeHost], ["roleHost", _roleHost], ["canHost", !_inS], ["canRejoin", _canRejoin],
        ["mch", _mch], ["world", _ban], ["sw", _showSw && {!_ban}], ["stay", _hasRef || _hasWarn],
        ["pend", _hasPend], ["mfc", _mfc], ["busy", _busy], ["confirm", _conf],
        ["hx", (_hv getOrDefault ["hx", false]) isEqualTo true], ["hmTunnel", (_hv getOrDefault ["hmTunnel", false]) isEqualTo true],
        ["hmShared", (_hv getOrDefault ["hmShared", false]) isEqualTo true],
        ["ad0", _adN > 0], ["ad1", _adN > 1], ["ad2", _adN > 2], ["ad3", _adN > 3], ["adMore", _adN > 4],
        ["un", _unRows > 0], ["unSel", _unDis], ["unAct", _unAct],
        ["epOff", _epOff], ["epBak", _epBak], ["cpass", _cpass], ["pplInfo", _pplInfo != ""],
        ["alw", _alw], ["alwLock", _alwLock], ["alwList", _alwList], ["alwMem", _alwMem != ""], ["noRest", _noRest != ""],
        ["imp", _imStage in ["pick", "ready"]], ["impReady", _imStage == "ready"], ["impCan", _imCan], ["impSwap", _imSwap],
        ["repDumps", "dumps" in _caps], ["repMission", "mission" in _caps], ["repPerf", "perf" in _caps],
        ["repBusy", (_rep select 0) == "busy"], ["repRes", (_rep select 2) != ""], ["repDone", (_rep select 0) == "done"],
        ["repIdle", (_rep select 0) in ["", "error"]], ["repPlan", ((_rep select 0) == "") && {(_plan select 2) != ""}]
    ];
    // Visibility is decided here and in fn_dockFlow into one table (idc -> shown), then applied
    // once, only where it differs from the screen: no control is shown and hidden again in the
    // same refresh, so a frame drawn in between cannot show it (the refresh loop is scheduled).
    // This is the 0.7.0 flicker fix, and AT192 checks it. Setting ctrlShow directly in each
    // section looks simpler and brings the blinking back.
    private _want = createHashMap;
    private _ruled = createHashMap;
    private _ok = true;
    {
        _ok = true;
        {
            if ((_x select [0, 1]) == "!") then {
                if (_flags getOrDefault [_x select [1], false]) then { _ok = false; };
            } else {
                if (!(_flags getOrDefault [_x, false])) then { _ok = false; };
            };
        } forEach (_x select 1);
        _ruled set [_x select 0, true];
        _want set [_x select 0, _ok];
    } forEach (["vis"] call EEM_fnc_dockGeom);
    private _pg = 313870 + _tab;
    {
        {
            if (!(_ruled getOrDefault [_x, false])) then { _want set [_x, true]; };
        } forEach (_x select 1);
    } forEach (["rows", _pg] call EEM_fnc_dockGeom);

    // Open cards: Session opens Host out of a session; Work opens Merge conflicts while a
    // merge is refused, else Versions. A title click holds until that state key changes.
    private _cards = uiNamespace getVariable ["EEM_dockCards", createHashMap];
    if (!(_cards isEqualType createHashMap)) then { _cards = createHashMap; };
    private _sk = createHashMap;
    private _user = uiNamespace getVariable ["EEM_dockCardUser", createHashMap];
    if (!(_user isEqualType createHashMap)) then { _user = createHashMap; };
    private _def = "";
    private _key = "";
    private _u = [];
    {
        _key = str [_inS, _hasPend, _host];
        _def = "";
        if ((_x == 313870) && {!_inS}) then { _def = "host"; };
        if ((_x == 313872) && {_inS}) then { _def = ["versions", "merge"] select _hasPend; };
        _sk set [_x, _key];
        _u = _user getOrDefault [_x, []];
        if ((_u isEqualType []) && {(count _u) == 2} && {(_u select 0) isEqualTo _key}) then { _def = _u select 1; };
        _cards set [_x, _def];
    } forEach (["pages"] call EEM_fnc_dockGeom);
    uiNamespace setVariable ["EEM_dockCards", _cards];
    uiNamespace setVariable ["EEM_dockCardSk", _sk];
    {
        _c = [_x select 0] call EEM_fnc_dockCtrl;
        _t = "+  ";
        if ((_cards getOrDefault [_x select 2, ""]) isEqualTo (_x select 1)) then { _t = "-  "; };
        if (!isNull _c) then { _c ctrlSetText (_t + ([("eden." + (ctrlClassName _c))] call EEM_fnc_tr)); };
    } forEach (["sections"] call EEM_fnc_dockGeom);

    // Lists of the visible page.
    if (_tab == 0) then {
        [313887, missionNamespace getVariable ["EEM_dockLobbies", []]] call EEM_fnc_dockLists;
    };
    if (_tab == 1) then {
        _rows = [];
        _col = [missionNamespace getVariable ["EEM_myColor", []]] call EEM_fnc_colorParse;
        if ((count _col) != 4) then { _col = []; };
        _rows pushBack [(["dock.people.you", call EEM_fnc_myName, _cur] call EEM_fnc_tr), _col, _me, 0];
        private _elsewhere = 0;
        private _editing = ["dock.people.editing"] call EEM_fnc_tr;
        private _mk = "";
        {
            if (_x isEqualType createHashMap) then {
                private _cid = _x getOrDefault ["clientId", ""];
                if ((_cid isEqualType "") && {_cid != ""} && {_cid != _me}) then {
                    private _br = _x getOrDefault ["branch", "main"];
                    private _ed = _x getOrDefault ["editing", ""];
                    private _tag = "";
                    if ((_ed isEqualType "") && {_ed != ""}) then { _tag = "  " + _editing; };
                    // Host and admins: who this is to the server (fn_people), e.g. "(new)".
                    _mk = ["mark", _cid] call EEM_fnc_people;
                    if (_mk != "") then { _tag = _tag + "  (" + _mk + ")"; };
                    if !(_br isEqualTo _cur) then { _elsewhere = _elsewhere + 1; };
                    _col = [_x getOrDefault ["color", []]] call EEM_fnc_colorParse;
                    if ((count _col) != 4) then { _col = []; };
                    _rows pushBack [format ["%1  [%2]%3", _x getOrDefault ["name", _cid], _br, _tag], _col, _cid, 0];
                };
            };
        } forEach _cache;
        // Who is kept out after a kick (lobby.state bans of this session, fn_lobbyCode): one row
        // each, "ban:" + id, after the people here and not counted with them.
        private _here = count _rows;
        {
            if ((_x isEqualType createHashMap) && {((_x getOrDefault ["clientId", ""]) isEqualType "")} && {(_x getOrDefault ["clientId", ""]) != ""}) then {
                _rows pushBack [(["dock.people.banned", [_x getOrDefault ["clientId", ""]] call EEM_fnc_banName, [_x getOrDefault ["until", 0]] call EEM_fnc_banUntil] call EEM_fnc_tr), [0.6, 0.6, 0.6, 1], ("ban:" + (_x getOrDefault ["clientId", ""])), 0];
            };
        } forEach ([[], missionNamespace getVariable ["EEM_lobbyBans", []]] select ((missionNamespace getVariable ["EEM_lobbyBansSid", ""]) isEqualTo (call EEM_fnc_actSid)));
        [313890, _rows] call EEM_fnc_dockLists;
        // The selected member's detail (fn_people "detail"): plain text, the server's words are data.
        _c = [314306] call EEM_fnc_dockCtrl;
        if ((!isNull _c) && {(ctrlText _c) != _pplInfo}) then { _c ctrlSetText _pplInfo; };
        _t = (["dock.people", _here, _here] call EEM_fnc_trPlural) + ", " + (["dock.people.else", _elsewhere] call EEM_fnc_tr);
        _c = [313892] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText _t; };
    };
    if (_tab == 2) then {
        _rows = [];
        private _mergedTag = ["dock.br.merged"] call EEM_fnc_tr;
        {
            if (_x isEqualType []) then {
                private _bn = _x select 0;
                private _mk2 = "   ";
                if (_bn isEqualTo _cur) then { _mk2 = " * "; };
                private _md = "";
                if ((_x select 3) isEqualTo true) then { _md = " " + _mergedTag; };
                private _who = "";
                {
                    if ((_x isEqualType createHashMap) && {(_x getOrDefault ["branch", "main"]) isEqualTo _bn}) then { _who = _who + " " + (_x getOrDefault ["name", ""]); };
                } forEach _cache;
                if (_who != "") then { _who = "  -" + _who; };
                _rows pushBack [format ["%1%2 [%3]%4%5", _mk2, _bn, _x select 2, _md, _who], [], _bn, 0];
            };
        } forEach (missionNamespace getVariable ["EEM_branches", []]);
        [313898, _rows] call EEM_fnc_dockLists;
        _rows = [];
        {
            if ((_x isEqualType []) && {(count _x) >= 3}) then {
                _t = format ["#%1   %2", _x select 0, _x select 1];
                if ((count _x) >= 5) then { _t = format ["#%1   %2   -   %3   %4", _x select 0, _x select 1, _x select 3, _x select 4]; };
                _rows pushBack [_t, [], (str (_x select 0)), 0];
            };
        } forEach _snaps;
        [313904, _rows] call EEM_fnc_dockLists;
        _rows = [];
        {
            if ((_x isEqualType []) && {(count _x) >= 6}) then {
                _k = ["restore", "resync", "manual"] find (_x select 2);
                _t = _x select 2;
                if (_k >= 0) then { _t = [(["dock.safety.why.restore", "dock.safety.why.resync", "dock.safety.why.manual"] select _k)] call EEM_fnc_tr; };
                _rows pushBack [(["dock.safety.row", (_x select 1) select [5], _x select 4, _x select 5, _t] call EEM_fnc_tr), [], _x select 0, 0];
            };
        } forEach _safe;
        reverse _rows;
        [314072, _rows] call EEM_fnc_dockLists;
        _rows = [];
        if (_hasPend) then {
            private _ids = uiNamespace getVariable ["EEM_dockMergeById", createHashMap];
            if (!(_ids isEqualType createHashMap)) then { _ids = createHashMap; };
            private _mn = uiNamespace getVariable ["EEM_mergeConflicts", createHashMap];
            if (!(_mn isEqualType createHashMap)) then { _mn = createHashMap; };
            private _wTgt = ["dock.merge.theirs"] call EEM_fnc_tr;
            private _wCopy = ["dock.merge.mine"] call EEM_fnc_tr;
            {
                if ((_x isEqualType []) && {(count _x) >= 3}) then {
                    private _ct = _x select 2;
                    private _cut = _ct find " (";
                    if (_cut > 0) then { _ct = _ct select [0, _cut]; };
                    // Server words: "ours" is the target, "theirs" the copy being merged.
                    _ct = _ct regexReplace ["\bours\b", _wTgt];
                    _ct = _ct regexReplace ["\btheirs\b", _wCopy];
                    private _sd = _ids getOrDefault [_x select 0, "theirs"];
                    _rows pushBack [format ["[%1]  %2", _sd call _side, _ct], [], _x select 0, 0];
                };
            } forEach (_mn getOrDefault ["items", []]);
        };
        [314075, _rows] call EEM_fnc_dockLists;
    };
    [_pg, _want] call EEM_fnc_dockFlow;
    // The command line's answer area, after the flow so it wraps at the width just laid out;
    // refilled only when the answer, the width or the language changed.
    ["paint"] call EEM_fnc_cmdOut;
    private _chg = 0;
    {
        _c = [_x] call EEM_fnc_dockCtrl;
        if ((!isNull _c) && {!((ctrlShown _c) isEqualTo _y)}) then { _c ctrlShow _y; _chg = _chg + 1; };
    } forEach _want;
    uiNamespace setVariable ["EEM_dockVisChanges", _chg];
    true
