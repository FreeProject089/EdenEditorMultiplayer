    // Dock command line: runs the same actions as the buttons.   [text] call EEM_fnc_dockCmd
    //   help | connect | disconnect | sessions | invite | leave | who
    //   host [title] [private]      join <code or pasted invite line>
    //   open <session|people|git|snapshots|you>  (fn_menuOpen)   howto
    //   mine                        merge [from [into]]
    //   branch list|new <n>|switch <n>|merge <from> [into]|delete <n>
    //   save [label] | restore [rev] | versions | undo | redo | resync | verify | backup | sqm | export
    //   name <text> | server <ws://host:port> | peers | active | toasts | app | local | console | about
    // No quoting: everything after the command word is the argument ("save before the bridge").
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
    switch (_c) do {
        case "help": {
            _t = ["cmd.help"] call EEM_fnc_tr;
            [_t] call EEM_fnc_dockNote;
        };
        case "connect": { ["connect"] call EEM_fnc_dockAct; };
        case "disconnect": { ["disconnect"] call EEM_fnc_dockAct; };
        case "sessions": { ["sessions"] call EEM_fnc_dockAct; };
        case "invite": { ["copyInvite"] call EEM_fnc_dockAct; };
        case "leave": { ["leave"] call EEM_fnc_dockAct; };
        case "who": { ["tab1"] call EEM_fnc_dockAct; };
        case "host": {
            _t = "public";
            if (_n > 0) then {
                if ((toLower (_rest select (_n - 1))) == "private") then {
                    _t = "private";
                    _rest = _rest select [0, _n - 1];
                    _arg = _rest joinString " ";
                };
            };
            _a = createHashMapFromArray [["title", _arg], ["visibility", _t]];
            [ "lobby.create", _a, (["cmd.creatingSession"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        // Same flow as Join by invite: a bare code or the whole invite line.
        case "join": { [_arg] call EEM_fnc_dockJoinInvite; };
        case "open": { [toLower _arg] call EEM_fnc_menuOpen; };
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
        case "restore": {
            _a = createHashMapFromArray [["rev", (parseNumber _arg)]];
            if (_arg == "") then { _a = createHashMapFromArray [["rev", -1]]; };
            [ "snapshot.restore", _a, (["cmd.restoring"] call EEM_fnc_tr) ] call EEM_fnc_dockCall;
        };
        case "versions": { ["tab3"] call EEM_fnc_dockAct; };
        case "undo": { ["undo"] call EEM_fnc_dockAct; };
        case "redo": { ["redo"] call EEM_fnc_dockAct; };
        case "resync": { ["resync"] call EEM_fnc_dockAct; };
        case "verify": { ["verify"] call EEM_fnc_dockAct; };
        // Host only (the server refuses anyone else): "codesync on" / "codesync off".
        case "codesync": { [((toLower _arg) == "on")] call EEM_fnc_codeSyncSet; };
        case "backup": { ["backup"] call EEM_fnc_dockAct; };
        case "sqm": { ["saveDisk"] call EEM_fnc_dockAct; };
        case "export": { ["exportHistory"] call EEM_fnc_dockAct; };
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
    true
