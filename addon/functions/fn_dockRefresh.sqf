    // Repaints the dock from addon state: state dot and word, the status and next-step sentences,
    // which controls the state uses (the "vis" table of fn_dockGeom), toggle labels and the visible
    // page's list, then stacks the page (fn_dockFlow).   [] call EEM_fnc_dockRefresh
    // Runs twice a second (fn_dockInit) and after each action, so it returns early while hidden.
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { false };
    if (!(ctrlShown _g)) exitWith { false };
    // Eden's panels moved, the window was resized or the UI scale changed: lay the dock out again.
    ["auto"] call EEM_fnc_dockLayout;
    // Folded: only the rail, whose dot carries the state.
    private _fold = (missionNamespace getVariable ["EEM_dockCollapsed", false]) isEqualTo true;
    private _st = [] call EEM_fnc_dockStatus;
    if (_fold) exitWith {
        private _rl = [314030] call EEM_fnc_dockCtrl;
        if (!isNull _rl) then { _rl ctrlSetBackgroundColor (["color", _st select 2] call EEM_fnc_dockGeom); };
        true
    };
    private _on = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    private _wsUp = (missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo true;
    private _sid = call EEM_fnc_actSid;
    private _joined = (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true;
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    private _from = missionNamespace getVariable ["EEM_dockFrom", "main"];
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
    private _nl = "";
    private _b = false;
    _nl = toString [10];

    // One word and a coloured dot for the state of fn_dockStatus (colours from theme/tokens.json).
    if (_state == "connected") then { _word = ["dock.word.connected"] call EEM_fnc_tr; };
    if (_state == "down") then { _word = ["dock.word.down"] call EEM_fnc_tr; };
    if (_state == "session") then { _word = ["dock.word.session"] call EEM_fnc_tr; };
    if (_state == "busy") then { _word = ["dock.word.busy"] call EEM_fnc_tr; };
    if (_state == "world") then { _word = ["dock.word.world"] call EEM_fnc_tr; };
    _c = [313853] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetBackgroundColor (["color", _state] call EEM_fnc_dockGeom); };
    _c = [313854] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _word; };
    // One status sentence, then the next step, in the player's language (fn_dockStatus).
    _c = [314010] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (_st select 0); };
    _c = [314021] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (_st select 1); };

    // The presence frame includes me.
    private _others = 0;
    {
        if (_x isEqualType createHashMap) then {
            if (!((_x getOrDefault ["clientId", ""]) isEqualTo _me)) then { _others = _others + 1; };
        };
    } forEach _cache;
    // The header has room for the number only at Eden's font size; the status line says "N here".
    _t = str (_others + 1);
    if (_sid == "") then { _t = ""; };
    _c = [313855] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };

    // Session page. Out of a session: host, join, the list (only while connected), the four steps
    // (only while offline). In a session: what to send to friends, the mission, leave.
    // Same rule as fn_dockStatus: EEM_menuSession outlives a Disconnect, so the socket counts too.
    private _inS = _on && {_sid != ""};
    private _help = diag_tickTime < (uiNamespace getVariable ["EEM_dockHelpUntil", -1]);
    private _mch = (missionNamespace getVariable ["EEM_missionChanged", ""]) in ["new", "load"];
    private _ls = [] call EEM_fnc_lastSession;
    private _canRejoin = (!_joined) && {((_ls getOrDefault ["from", ""]) in ["eden", "process"])};
    private _lt = "";
    _lt = _ls getOrDefault ["title", ""];
    if (_lt == "") then { _lt = _ls getOrDefault ["sid", ""]; };
    if (_inS) then {
        private _host = (missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid;
        private _addrs = ["addrs"] call EEM_fnc_dockInvite;
        private _lines = [["dock.share.title"] call EEM_fnc_tr];
        if (_host) then {
            _lines pushBack (["dock.share.code", missionNamespace getVariable ["EEM_joinCode", "?"]] call EEM_fnc_tr);
        } else {
            _lines pushBack (["dock.share.session", _sid] call EEM_fnc_tr);
        };
        if ((count _addrs) > 0) then {
            _lines pushBack (["dock.share.addr", _addrs joinString "  "] call EEM_fnc_tr);
        } else {
            _lines pushBack (["dock.share.noAddr"] call EEM_fnc_tr);
        };
        if (_host) then {
            // The port of the address this game really uses (the server may run on 8091 or later).
            private _up = (missionNamespace getVariable ["EEM_menuUrl", ""]) splitString ":/";
            private _port = "443";
            if ((count _up) > 0) then { if ((_up select 0) == "ws") then { _port = "80"; }; };
            if ((count _up) > 2) then { if ((parseNumber (_up select 2)) > 0) then { _port = _up select 2; }; };
            _lines pushBack (["dock.share.outside", _port] call EEM_fnc_tr);
        } else {
            _lines pushBack (["dock.share.member"] call EEM_fnc_tr);
        };
        _t = _lines joinString _nl;
    } else {
        _t = ["panel.sessions.serverSet", missionNamespace getVariable ["EEM_menuUrl", "-"]] call EEM_fnc_tr;
        // When this game process knows the last session, Connect becomes Rejoin (AGENTS.md §4.26).
        if (_canRejoin) then { _t = format [(["dock.lastSession"] call EEM_fnc_tr), missionNamespace getVariable ["EEM_menuUrl", "-"], _lt, _nl]; };
    };
    _c = [313880] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    // Friend instructions, under the Share section: one line, the steps in the tooltip.
    _t = ["dock.share.friend", worldName] call EEM_fnc_tr;
    _c = [314015] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.share.friendShort", worldName] call EEM_fnc_tr); _c ctrlSetTooltip _t; };
    _c = [314017] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (["dock.howto", _nl] call EEM_fnc_tr); };
    // "Advanced" (server address, connect, public sessions): folded by default, kept per profile.
    private _adv = (profileNamespace getVariable ["EEM_dockAdv", false]) isEqualTo true;
    _t = ["dock.adv.closed"] call EEM_fnc_tr;
    if (_adv) then { _t = ["dock.adv.open"] call EEM_fnc_tr; };
    _c = [314031] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    // Sync section: whether changes are flowing and when this game last sent one.
    private _q = count (missionNamespace getVariable ["EEM_applyQueue", []]);
    private _sy = ["dock.sync.ok"] call EEM_fnc_tr;
    if (_q > 0) then { _sy = ["dock.sync.busy", _q] call EEM_fnc_tr; };
    private _otx = missionNamespace getVariable ["EEM_lastOpTx", []];
    _t = ["dock.sync.lineNone", _sy] call EEM_fnc_tr;
    if ((_otx isEqualType []) && {(count _otx) >= 3}) then { _t = ["dock.sync.line", _sy, round (diag_tickTime - (_otx select 0))] call EEM_fnc_tr; };
    _c = [314037] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    // Fixed short label to fit the button width (tools/dock_geometry.cjs); the name is in the info block.
    _t = ["dock.connect"] call EEM_fnc_tr;
    if (_canRejoin) then { _t = ["dock.rejoin"] call EEM_fnc_tr; };
    _c = [313881] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    if (!isNull _c) then { _c ctrlEnable ((!_on) || _canRejoin); };
    // Saving only matters to Eden (the file sync binds to the saved folder).
    _c = [314012] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable is3DEN; };
    // One flow at a time: host and join stay greyed while one runs.
    _b = ((uiNamespace getVariable ["EEM_dockFlow", ""]) == "");
    _c = [313883] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _b; };
    // After the host left (fn_hostGone), Host session is the primary action: focused once.
    if ((!isNull _c) && {!_inS} && {(uiNamespace getVariable ["EEM_hostGoneFocus", false]) isEqualTo true}) then {
        ctrlSetFocus _c;
        uiNamespace setVariable ["EEM_hostGoneFocus", false];
        diag_log "[EEM] dockRefresh: Host session focused after the host left";
    };
    _c = [313884] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _b; };
    _c = [313882] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _on; };

    // Copy and merge only make sense in a session.
    _c = [313860] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable (_sid != ""); };
    _c = [313861] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable ((_sid != "") && {_cur != "main"}); };

    // Branch page header and dependent buttons.
    private _snaps = missionNamespace getVariable ["EEM_snapshots", []];
    private _nv = count _snaps;
    _t = ["dock.br.head", _cur, _from, _nv] call EEM_fnc_tr;
    _c = [313893] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    private _pend = missionNamespace getVariable ["EEM_dockPending", []];
    private _hasPend = ((count _pend) == 2);
    _c = [313896] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _hasPend; };
    _c = [313897] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlEnable _hasPend; };
    _t = uiNamespace getVariable ["EEM_dockMergeText", ""];
    if (_t == "") then { _t = ["dock.br.help"] call EEM_fnc_tr; };
    _c = [313903] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };

    // Settings labels carry the current state so a click is never ambiguous.
    // Settings toggles: "[X] " / "[ ] " and the translated label (fn_dockToggle).
    _t = ["dock.set.peers", missionNamespace getVariable ["EEM_showPeers", true]] call EEM_fnc_dockToggle;
    _c = [313912] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = ["dock.set.active", missionNamespace getVariable ["EEM_presenceActiveOnly", false]] call EEM_fnc_dockToggle;
    _c = [313913] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = ["dock.set.toasts", missionNamespace getVariable ["EEM_toasts", true]] call EEM_fnc_dockToggle;
    _c = [313914] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = ["setup"] call EEM_fnc_localCopyText;
    _c = [314020] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _k = profileNamespace getVariable ["EEM_autoSaveMin", 0];
    _t = ["dock.auto.off"] call EEM_fnc_tr;
    if (_k in [5, 10, 30]) then { _t = ["dock.auto.min", _k] call EEM_fnc_tr; };
    _c = [313908] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = "dock.side.left";
    if ((missionNamespace getVariable ["EEM_dockSide", "left"]) isEqualTo "right") then { _t = "dock.side.right"; };
    _t = ["dock.side", [_t] call EEM_fnc_tr] call EEM_fnc_tr;
    _c = [313915] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = ["dock.set.mapMem", missionNamespace getVariable ["EEM_mapMembers", true]] call EEM_fnc_dockToggle;
    _c = [313976] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = ["dock.set.pingSnd", missionNamespace getVariable ["EEM_pingSound", true]] call EEM_fnc_dockToggle;
    _c = [313977] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _t = ["dock.set.edenStart", profileNamespace getVariable ["EEM_openEdenAtStart", false]] call EEM_fnc_dockToggle;
    _c = [313968] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    _c = [314018] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText ([] call EEM_fnc_langLabel); };

    // Hosting block (fn_hostingState "view": the pure state -> UI decision the autotest checks).
    private _hv = ["view", uiNamespace getVariable ["EEM_hosting", createHashMap], profileNamespace getVariable ["EEM_hostingMode", "lan"]] call EEM_fnc_hostingState;
    _c = [314061] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (_hv getOrDefault ["line", ""]); };
    _c = [314062] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText (_hv getOrDefault ["modeLabel", ""]); };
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

    // "Not synced: different map" banner and its two actions.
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
    if ((count _t) > 15) then { _t = ["eden.EEM_SessSwitch"] call EEM_fnc_tr; };
    _c = [313966] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _t; };
    // Mission files status, in the Mission section while no map switch is pending.
    private _mf = [] call EEM_fnc_mfileDockLine;
    _c = [313978] call EEM_fnc_dockCtrl;
    if (!isNull _c) then { _c ctrlSetText _mf; };

    // Collapsible sections of the Session page: the state opens the ones it needs (not connected:
    // Session, the guide and Advanced; hosting: Hosting + Share; member: Session + Sync; a mission
    // change opens Mission). A header click (fn_dockAct secToggle) opens one and folds the others,
    // until the state changes. Kept in uiNamespace (AGENTS.md 4.26). fn_dockFlow folds the rest.
    private _hostS = _inS && {((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid)};
    private _sk = "off";
    if (_inS) then { _sk = "member"; };
    if (_hostS) then { _sk = "host"; };
    private _open = ["session"];
    if (_sk == "member") then { _open = ["session", "sync"]; };
    if (_sk == "host") then { _open = ["hosting", "share"]; };
    if (_mch && {_inS}) then { _open pushBackUnique "mission"; };
    private _su = uiNamespace getVariable ["EEM_dockSecUser", []];
    if ((_su isEqualType []) && {(count _su) == 2} && {((_su select 0) isEqualTo _sk)}) then { _open = +(_su select 1); };
    uiNamespace setVariable ["EEM_dockSecOpen", [_sk, _open]];
    {
        _c = [_x select 0] call EEM_fnc_dockCtrl;
        _t = "+  ";
        if ((_x select 1) in _open) then { _t = "-  "; };
        if (!isNull _c) then { _c ctrlSetText (_t + ([("eden." + (ctrlClassName _c))] call EEM_fnc_tr)); };
    } forEach (["sections"] call EEM_fnc_dockGeom);

    // What the state uses. Each control of the "vis" table (fn_dockGeom) shows when all its flags
    // hold ("!flag" = the flag does not); a control of the page with no rule always shows. Hidden
    // controls take no room: fn_dockFlow stacks what is left.
    private _flags = createHashMapFromArray [
        ["inS", _inS], ["on", _on], ["adv", _adv || _canRejoin], ["mch", _mch && {!_help}], ["help", _help],
        ["guide", (!_inS) || _help], ["info", _inS || _adv || _canRejoin],
        ["world", _ban], ["sw", _showSw && {!_ban}], ["stay", _hasRef || _hasWarn],
        ["files", (!_showSw) && {_mf != ""}], ["pend", _hasPend],
        ["hx", (_hv getOrDefault ["hx", false]) isEqualTo true], ["hmTunnel", (_hv getOrDefault ["hmTunnel", false]) isEqualTo true],
        ["hmShared", (_hv getOrDefault ["hmShared", false]) isEqualTo true]
    ];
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
        _c = [_x select 0] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlShow _ok; };
    } forEach (["vis"] call EEM_fnc_dockGeom);
    private _pg = 313870 + _tab;
    {
        {
            if (!(_ruled getOrDefault [_x, false])) then {
                _c = [_x] call EEM_fnc_dockCtrl;
                if (!isNull _c) then { _c ctrlShow true; };
            };
        } forEach (_x select 1);
    } forEach (["rows", _pg] call EEM_fnc_dockGeom);

    // List of the visible page.
    if (_tab == 0) then {
        _rows = missionNamespace getVariable ["EEM_dockLobbies", []];
        [313887, _rows] call EEM_fnc_dockLists;
    };
    if (_tab == 1) then {
        _rows = [];
        _col = [missionNamespace getVariable ["EEM_myColor", []]] call EEM_fnc_colorParse;
        if ((count _col) != 4) then { _col = []; };
        _t = ["dock.people.you", call EEM_fnc_myName, _cur] call EEM_fnc_tr;
        _rows pushBack [_t, _col, _me, 0];
        private _elsewhere = 0;
        private _editing = ["dock.people.editing"] call EEM_fnc_tr;
        {
            if (_x isEqualType createHashMap) then {
                private _cid = _x getOrDefault ["clientId", ""];
                if ((_cid isEqualType "") && {_cid != ""} && {_cid != _me}) then {
                    private _nm = _x getOrDefault ["name", _cid];
                    private _br = _x getOrDefault ["branch", "main"];
                    private _ed = _x getOrDefault ["editing", ""];
                    private _tag = "";
                    if ((_ed isEqualType "") && {_ed != ""}) then { _tag = "  " + _editing; };
                    if !(_br isEqualTo _cur) then { _elsewhere = _elsewhere + 1; };
                    _col = [_x getOrDefault ["color", []]] call EEM_fnc_colorParse;
                    if ((count _col) != 4) then { _col = []; };
                    _t = format ["%1  [%2]%3", _nm, _br, _tag];
                    _rows pushBack [_t, _col, _cid, 0];
                };
            };
        } forEach _cache;
        [313890, _rows] call EEM_fnc_dockLists;
        // "3 members, 1 on another copy": the count goes through the plural rule of the language.
        _t = (["dock.people", count _rows, count _rows] call EEM_fnc_trPlural) + ", " + (["dock.people.else", _elsewhere] call EEM_fnc_tr);
        _c = [313892] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { _c ctrlSetText _t; };
    };
    if (_tab == 2) then {
        _rows = [];
        private _mergedTag = ["dock.br.merged"] call EEM_fnc_tr;
        {
            if (_x isEqualType []) then {
                private _bn = _x select 0;
                private _bc = _x select 2;
                private _mk = "   ";
                if (_bn isEqualTo _cur) then { _mk = " * "; };
                private _md = "";
                if ((_x select 3) isEqualTo true) then { _md = " " + _mergedTag; };
                // Who is on this branch (the presence frame includes me).
                private _who = "";
                {
                    if (_x isEqualType createHashMap) then {
                        if ((_x getOrDefault ["branch", "main"]) isEqualTo _bn) then { _who = _who + " " + (_x getOrDefault ["name", ""]); };
                    };
                } forEach _cache;
                if (_who != "") then { _who = "  -" + _who; };
                _t = format ["%1%2 [%3]%4%5", _mk, _bn, _bc, _md, _who];
                _rows pushBack [_t, [], _bn, 0];
            };
        } forEach (missionNamespace getVariable ["EEM_branches", []]);
        [313898, _rows] call EEM_fnc_dockLists;
    };
    if (_tab == 3) then {
        _rows = [];
        {
            if ((_x isEqualType []) && {(count _x) >= 3}) then {
                _t = format ["#%1   %2", _x select 0, _x select 1];
                if ((count _x) >= 5) then {
                    _t = format ["#%1   %2   -   %3   %4", _x select 0, _x select 1, _x select 3, _x select 4];
                };
                _rows pushBack [_t, [], (str (_x select 0)), 0];
            };
        } forEach (missionNamespace getVariable ["EEM_snapshots", []]);
        [313904, _rows] call EEM_fnc_dockLists;
    };
    [_pg] call EEM_fnc_dockFlow;
    true
