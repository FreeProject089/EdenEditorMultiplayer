    // Dock command line: runs the same actions as the buttons.
    //   [text] call EEM_fnc_dockCmd  ->  true, or false for an empty line
    //   help | connect | disconnect | sessions | invite | leave | who | howto | about
    //   host [title] [private|public]  visibility [private|public]  join <code or invite line>
    //   open status|sessions|people|git|activity|snapshots|you|docs|about|content  (fn_menuOpen)
    //   mine                        merge [from [into]]
    //   branch list|new <n>|switch <n>|merge <from> [into]|delete <n>
    //   save [label] | restore [rev] | versions | undo | redo | resync | verify | codesync on|off
    //   backup | sqm | export | import [file]
    //   name <text> | server <ws://host:port> | lang auto|en|fr | width compact|normal|wide
    //   peers | active | toasts | app | local | console
    //   perf start [s]|stop|status | log debug on|off | log status   (fn_diagCmd)
    // No quoting: everything after the command word is the argument ("save before the bridge").
    // Everything said about the line, now or when the server answers, shows in the card's answer
    // area under the box (fn_cmdOut), not as a toast; the footer keeps a one-line status.
    params [["_line", "", [""]]];
    _line = trim _line;
    if (_line == "") exitWith { false };
    private _w = _line splitString " ";
    private _c = toLower (_w select 0);
    private _rest = _w select [1, (count _w) - 1];
    private _arg = _rest joinString " ";
    private _n = count _rest;
    private _sub = "";
    private _a = createHashMap;
    private _t = "";
    diag_log text format ["[EEM] dockCmd: %1", _c];
    ["begin", _line] call EEM_fnc_cmdOut;
    switch (_c) do {
        // One line per theme; every word here is a case below or of fn_diagCmd.
        case "help": {
            ["add", (["cmd.help.session"] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
            ["add", (["cmd.help.copies"] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
            ["add", (["cmd.help.versions"] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
            ["add", (["cmd.help.files"] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
            ["add", (["cmd.help.settings"] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
            ["add", (["cmd.help.panel"] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
            ["add", (["cmd.help.diag"] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
            // The main menu's EEM screen has no card: the list shows as a hint there.
            if (is3DEN) then {
                [(["cmd.helpFoot"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            } else {
                hint ((((uiNamespace getVariable ["EEM_cmdOut", ["", []]]) select 1) apply { _x select 0 }) joinString (toString [10]));
            };
        };
        case "perf": {
            _t = [_w] call EEM_fnc_diagCmd;
            [_t] call EEM_fnc_dockNote;
        };
        case "log": {
            _t = [_w] call EEM_fnc_diagCmd;
            [_t] call EEM_fnc_dockNote;
        };
        case "connect": { ["connect"] call EEM_fnc_dockAct; };
        case "disconnect": { ["disconnect"] call EEM_fnc_dockAct; };
        case "sessions": { ["sessions"] call EEM_fnc_dockAct; };
        case "invite": { ["copyInvite"] call EEM_fnc_dockAct; };
        case "leave": { ["leave"] call EEM_fnc_dockAct; };
        case "who": { ["tab1"] call EEM_fnc_dockAct; };
        // "host [title] [private|public]": without the last word, the Host card's choice.
        case "host": {
            _t = profileNamespace getVariable ["EEM_hostVisibility", "public"];
            if (!(_t isEqualTo "private")) then { _t = "public"; };
            if (_n > 0) then {
                if ((toLower (_rest select (_n - 1))) in ["private", "public"]) then {
                    _t = toLower (_rest select (_n - 1));
                    _rest = _rest select [0, _n - 1];
                    _arg = _rest joinString " ";
                };
            };
            _a = createHashMapFromArray [["title", _arg], ["visibility", _t]];
            [ "lobby.create", _a, (["cmd.creatingSession"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        // "visibility": says it; "visibility private|public": the host switches the running session.
        case "visibility": {
            if ((toLower _arg) in ["private", "public"]) then {
                if ((["vis", call EEM_fnc_actSid] call EEM_fnc_dockInvite) isEqualTo (toLower _arg)) then {
                    ["add", ([(["dock.vis.statePub", "dock.vis.statePriv"] select ((toLower _arg) == "private"))] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
                } else {
                    ["sessVisFlip"] call EEM_fnc_dockAct;
                };
            } else {
                ["add", ([(["dock.vis.statePub", "dock.vis.statePriv"] select ((["vis", call EEM_fnc_actSid] call EEM_fnc_dockInvite) isEqualTo "private"))] call EEM_fnc_tr)] call EEM_fnc_cmdOut;
            };
        };
        // Same flow as Join by invite: a bare code or the whole invite line.
        case "join": { [_arg] call EEM_fnc_dockJoinInvite; };
        case "open": {
            if ((toLower _arg) in ["status", "sessions", "people", "git", "activity", "snapshots", "you", "docs", "about", "content"]) then {
                [toLower _arg] call EEM_fnc_menuOpen;
            } else {
                [(["cmd.use.open"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            };
        };
        case "howto": { ["help"] call EEM_fnc_dockAct; };
        // lang auto | en | fr  (the language of the EEM interface)
        case "lang": {
            if (_arg == "") then { [(["cmd.lang"] call EEM_fnc_tr)] call EEM_fnc_dockNote; } else { ["lang", toLower _arg] call EEM_fnc_dockAct; };
        };
        case "mine": { ["mine"] call EEM_fnc_dockAct; };
        case "merge": {
            if (_n >= 2) then {
                [(_rest select 0), (_rest select 1), "fail"] call EEM_fnc_dockMerge;
            } else {
                if (_n == 1) then {
                    [(_rest select 0), "main", "fail"] call EEM_fnc_dockMerge;
                } else {
                    ["mergeMine"] call EEM_fnc_dockAct;
                };
            };
        };
        case "branch": {
            if (_n == 0) then { _sub = "list"; } else { _sub = toLower (_rest select 0); };
            if (!(_sub in ["list", "new", "switch", "delete", "merge"])) then { [(["cmd.use.branch"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
            if (_sub == "list") then { ["tab2"] call EEM_fnc_dockAct; };
            if (_sub == "new") then {
                _a = createHashMapFromArray [["name", (_rest param [1, ""])]];
                [ "branch.create", _a, (["cmd.creatingBranch"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
            };
            if (_sub == "switch") then {
                _a = createHashMapFromArray [["name", (_rest param [1, ""])]];
                [ "branch.switch", _a, (["cmd.switching"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
            };
            if (_sub == "delete") then {
                _a = createHashMapFromArray [["name", (_rest param [1, ""])]];
                [ "branch.delete", _a, (["cmd.deleting"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
            };
            if (_sub == "merge") then {
                [(_rest param [1, ""]), (_rest param [2, "main"]), "fail"] call EEM_fnc_dockMerge;
            };
        };
        case "save": {
            _a = createHashMapFromArray [["label", _arg]];
            [ "snapshot.save", _a, (["cmd.saving"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        // restore alone: the last version; restore 12: version 12; anything else is not a number.
        case "restore": {
            _a = createHashMapFromArray [["rev", (parseNumber _arg)]];
            if (_arg == "") then { _a = createHashMapFromArray [["rev", -1]]; };
            private _no = ["note"] call EEM_fnc_restoreRight;
            if (_no != "") exitWith { [_no, 1] call EEM_fnc_dockNote; };
            if ((_arg == "") || {(str (parseNumber _arg)) isEqualTo _arg}) then {
                [ "snapshot.restore", _a, (["cmd.restoring"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
            } else {
                [(["cmd.use.restore"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            };
        };
        case "versions": { ["versions", 313872] call EEM_fnc_dockCardOpen; ["tab2"] call EEM_fnc_dockAct; };
        case "width": { ["dockWidth", _arg] call EEM_fnc_dockAct; };
        case "undo": { ["undo"] call EEM_fnc_dockAct; };
        case "redo": { ["redo"] call EEM_fnc_dockAct; };
        case "resync": { ["resync"] call EEM_fnc_dockAct; };
        case "verify": { ["verify"] call EEM_fnc_dockAct; };
        // Host only (the server refuses anyone else): "codesync on" / "codesync off".
        case "codesync": {
            if ((toLower _arg) in ["on", "off"]) then {
                [((toLower _arg) == "on")] call EEM_fnc_codeSyncSet;
            } else {
                [(["cmd.use.codesync"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
            };
        };
        case "backup": { ["backup"] call EEM_fnc_dockAct; };
        case "sqm": { ["saveDisk"] call EEM_fnc_dockAct; };
        // export: the panel's Export session (save, then the whole session to one file).
        // import: the file list in the panel; import <file>: that file (a name from the exports
        // folder or a full path), shown with its warnings before the two import buttons.
        case "export": { ["sessExport"] call EEM_fnc_dockAct; };
        case "import": {
            ["begin"] call EEM_fnc_sessImport;
            if (_arg != "") then { ["open", _arg] call EEM_fnc_sessImport; };
        };
        case "name": { ["setNameGo", _arg] call EEM_fnc_dockAct; };
        case "server": { ["setServerGo", _arg] call EEM_fnc_dockAct; };
        case "peers": { ["prefPeers"] call EEM_fnc_dockAct; };
        case "active": { ["prefActive"] call EEM_fnc_dockAct; };
        case "toasts": { ["prefToasts"] call EEM_fnc_dockAct; };
        case "app": { ["openApp"] call EEM_fnc_dockAct; };
        case "local": { ["localServer"] call EEM_fnc_dockAct; };
        case "console": { ["console"] call EEM_fnc_dockAct; };
        case "about": { ["about"] call EEM_fnc_dockAct; };
        default {
            _t = ["cmd.unknown", _c] call EEM_fnc_tr;
            [_t, 1] call EEM_fnc_dockNote;
        };
    };
    ["end"] call EEM_fnc_cmdOut;
    true
