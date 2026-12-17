    // EEM's keyboard shortcuts in Eden: which actions have one, their keys, and the rules for a
    // new combination. The one owner of the keys: the menu shows what this says (fn_uiMenuLabels),
    // the KeyDown hook of display 313 fires what this says (fn_keyDown), and the Settings card
    // edits it (fn_keysDock). Nothing in config.cpp carries a key any more.
    //   ["defs"] call EEM_fnc_keys                 -> [[id, default code, name key, menu text key], ...]
    //   ["code", [dik, shift, ctrl, alt]]          -> code: Eden's own form, dik + 512 Ctrl + 1024 Shift + 2048 Alt
    //   ["split", code]                            -> [dik, shift, ctrl, alt], [] when code is no key
    //   ["text", code]                             -> "Ctrl+Shift+E" in EEM_lang (the key from keyName)
    //   ["cfgCode", value]                         -> code of one value of a config shortcuts[] (12, "512 + 0x1F")
    //   ["eden"]                                   -> [[code, Eden's entry name, essential], ...]
    //   ["load"]                                   -> HashMap id -> code (profile on top of the defaults)
    //   ["get", id]                                -> code, -1 for no key
    //   ["find", code]                             -> the id bound to code, "" for none
    //   ["check", id, code]  /  ["set", id, code]  -> [verdict, detail]; set writes it on ok / eden
    //        verdicts: ok | eden (Eden uses it too, detail: its entry) | reserved (one of Eden's
    //        essential keys) | conflict (detail: the other EEM id) | needMod | invalid | unknown
    //        code -1 clears the action's key (always ok)
    //   ["reset"]                                  -> true: every action back on its default
    //   ["typing", ctrlType]                       -> true for a control that takes typed text
    //   ["fire", id]                               -> true: runs the action (dry while EEM_keysDry)
    //   ["menuText", textKey]                      -> an EEM menu entry's text, with its keys if it has some
    //   ["menu"]                                   -> repaints the EEM menu of display 313 (count)
    // Storage: profileNamespace "EEM_keys" = [[id, code], ...], only what differs from the default
    // (-1 = cleared); no variable at all means every default. uiNamespace "EEM_keysTable" holds the
    // resolved table so a key press reads no profile (uiNamespace survives a preview, AGENTS.md 4.26).
    params [["_mode", "", [""]], ["_a", 0], ["_b", 0]];
    // id, default, name, menu entry. The defaults are the keys of 0.6: Ctrl+Shift+E B H C M X, Alt+Q.
    // tools/gen_dock.cjs reads the id and name columns for the Settings rows (KEY_ROWS).
    private _defs = [
        ["toggle", 1554, "keys.act.toggle", "eden.EEM_MToggle"],
        ["saveNow", 1584, "keys.act.saveNow", "eden.EEM_MSaveNow"],
        ["history", 1571, "keys.act.history", "eden.EEM_MHistory"],
        ["mine", 1582, "keys.act.mine", "eden.EEM_MMine"],
        ["mergeMine", 1586, "keys.act.mergeMine", "eden.EEM_MMergeMine"],
        ["exportHistory", 1581, "keys.act.exportHistory", "eden.EEM_MExportHist"],
        ["ping", 2064, "keys.act.ping", ""]
    ];
    // DIK codes of the modifier keys themselves (Ctrl, Shift, Alt, left and right; the Windows and
    // menu keys): never the key of a shortcut, only what is held with it.
    private _mods = [29, 157, 42, 54, 56, 184, 219, 220, 221];
    private _ids = _defs apply { _x select 0 };
    private _i = 0;
    private _c = 0;
    private _s = [];
    private _t = "";
    private _v = [];
    private _m = createHashMap;
    private _res = "";
    private _ed = "";
    private _must = [];
    private _roots = [];
    private _cls = [];
    private _nm = "";
    private _vals = [];

    if (_mode == "defs") exitWith { +_defs };

    if (_mode == "code") exitWith {
        _v = [0, false, false, false];
        if ((_a isEqualType []) && {(count _a) >= 4} && {((_a select 0) isEqualType 0)}) then { _v = _a; } else { diag_log text format ["[EEM] keys code: needs [dik, shift, ctrl, alt], got %1", _a]; };
        _c = _v select 0;
        if ((_v select 2) isEqualTo true) then { _c = _c + 512; };
        if ((_v select 1) isEqualTo true) then { _c = _c + 1024; };
        if ((_v select 3) isEqualTo true) then { _c = _c + 2048; };
        _c
    };

    if (_mode == "split") exitWith {
        _s = [];
        if ((_a isEqualType 0) && {_a > 0} && {_a < 4096} && {(_a mod 512) > 0}) then {
            _s = [_a mod 512, ((floor (_a / 1024)) mod 2) == 1, ((floor (_a / 512)) mod 2) == 1, ((floor (_a / 2048)) mod 2) == 1];
        };
        _s
    };

    if (_mode == "text") exitWith {
        _s = ["split", _a] call EEM_fnc_keys;
        _v = [];
        if ((count _s) == 4) then {
            if ((_s select 2) isEqualTo true) then { _v pushBack (["keys.mod.ctrl"] call EEM_fnc_tr); };
            if ((_s select 1) isEqualTo true) then { _v pushBack (["keys.mod.shift"] call EEM_fnc_tr); };
            if ((_s select 3) isEqualTo true) then { _v pushBack (["keys.mod.alt"] call EEM_fnc_tr); };
            // keyName names the key in the game's language and wraps it in quotes: they go.
            _t = (keyName (_s select 0)) splitString """";
            _t = _t joinString "";
            if (_t == "") then { _t = format ["#%1", _s select 0]; };
            _v pushBack _t;
        };
        if ((count _v) == 0) then { _v = [["keys.none"] call EEM_fnc_tr]; };
        _v joinString "+"
    };

    if (_mode == "cfgCode") exitWith {
        // A config value is a number or a sum written as text: "512 + 0x1F", "512 + \t1024 + 0x2F"
        // (3den.pbo writes both forms). -1 when a part is neither decimal nor 0x hex.
        _c = -1;
        if (_a isEqualType 0) then { _c = _a; };
        if (_a isEqualType "") then {
            _c = 0;
            {
                _t = toLower _x;
                if ((_t select [0, 2]) == "0x") then {
                    _i = 0;
                    {
                        _s = "0123456789abcdef" find _x;
                        if ((_s < 0) || {_i < 0}) then { _i = -1; } else { _i = (_i * 16) + _s; };
                    } forEach ((_t select [2]) splitString "");
                    if ((_i < 0) || {_c < 0}) then { _c = -1; } else { _c = _c + _i; };
                } else {
                    // Decimal: nothing left once the digits are taken out.
                    if ((_c >= 0) && {_t != ""} && {(count (_t splitString "0123456789")) == 0}) then { _c = _c + (parseNumber _t); } else { _c = -1; };
                };
            } forEach (_a splitString ("+ " + (toString [9])));
        };
        _c
    };

    if (_mode == "eden") exitWith {
        // Eden's own shortcuts, read from the live config (3den Enhanced and other mods add theirs to
        // the same menu), plus the keys Eden needs that no menu entry names. Read once per game.
        _v = uiNamespace getVariable ["EEM_keysEden", []];
        if ((!(_v isEqualType [])) || {(count _v) == 0}) then {
            _v = [];
            // Refused, not only warned about: file (new, open, save, save as, merge a mission in),
            // undo / redo, clipboard, preview with briefing / camera (values of Display3DEN >>
            // Controls >> MenuStrip >> Items, 3den.pbo dumped with tools/arma_config_dump.py on
            // 2026-12-10), Alt+F4, and Shift with the default camera keys W A S D Q Z (Shift is
            // the camera's fast move; those are game controls, not config shortcuts).
            _must = [561, 536, 543, 1567, 562, 556, 533, 1580, 557, 558, 559, 1583, 1052, 1180, 1564, 1692, 2110, 1041, 1054, 1055, 1056, 1040, 1068];
            _roots = [configFile >> "Display3DEN" >> "Controls" >> "MenuStrip" >> "Items", configFile >> "Display3DEN" >> "ContextMenu" >> "Items"];
            {
                _cls = configProperties [_x, "isClass _x", true];
                for "_j" from 0 to ((count _cls) - 1) do {
                    // EEM's own menu entries take their keys from this table, not from the config.
                    if (!(((toLower (configName (_cls select _j))) select [0, 4]) isEqualTo "eem_")) then {
                        _nm = getText ((_cls select _j) >> "text");
                        if ((_nm select [0, 1]) == "$") then { _nm = localize (_nm select [1]); };
                        _vals = getArray ((_cls select _j) >> "shortcuts");
                        for "_k" from 0 to ((count _vals) - 1) do {
                            _c = ["cfgCode", _vals select _k] call EEM_fnc_keys;
                            // Keyboard codes only: a device form such as "0x00050000 + 0" (a controller
                            // button in ctrlShortcutButton) can never be an EEM key.
                            if ((count (["split", _c] call EEM_fnc_keys)) == 4) then { _v pushBack [_c, _nm, _c in _must]; };
                        };
                    };
                };
            } forEach _roots;
            {
                _c = _x;
                if ((_v findIf { (_x select 0) == _c }) < 0) then { _v pushBack [_c, "Eden", true]; }; // i18n-keep (a product name)
            } forEach _must;
            uiNamespace setVariable ["EEM_keysEden", _v];
            diag_log text format ["[EEM] keys: %1 Eden shortcuts read (%2 essential), supportInfo finds menuSetShortcut: %3 (menuSetText, used here: %4)", count _v, {(_x select 2) isEqualTo true} count _v, (count (supportInfo "b:menusetshortcut*")) > 0, (count (supportInfo "b:menusettext*")) > 0];
        };
        _v
    };

    if (_mode == "load") exitWith {
        { _m set [_x select 0, _x select 1]; } forEach _defs;
        _v = profileNamespace getVariable ["EEM_keys", []];
        if (!(_v isEqualType [])) then { _v = []; };
        _i = 0;
        {
            _s = ["split", _x param [1, 0]] call EEM_fnc_keys;
            if ((_x isEqualType []) && {(count _x) == 2} && {((_x select 0) isEqualType "")} && {((_x select 0) in _ids)} && {((_x select 1) isEqualTo -1) || {(count _s) == 4}}) then {
                _m set [_x select 0, _x select 1];
            } else {
                _i = _i + 1;
            };
        } forEach _v;
        // Two actions on one key (only a hand-edited profile gets there): the later one loses it.
        _s = [];
        {
            _c = _m getOrDefault [_x select 0, -1];
            if (_c > 0) then {
                if (_c in _s) then { _m set [_x select 0, -1]; _i = _i + 1; } else { _s pushBack _c; };
            };
        } forEach _defs;
        if (_i > 0) then { diag_log text format ["[EEM] keys: %1 stored shortcut(s) ignored (unknown action, bad value or a key used twice), profile value %2", _i, _v]; };
        uiNamespace setVariable ["EEM_keysTable", _m];
        _m
    };

    if (_mode == "get") exitWith {
        _m = uiNamespace getVariable ["EEM_keysTable", 0];
        if (!(_m isEqualType createHashMap)) then { _m = ["load"] call EEM_fnc_keys; };
        _m getOrDefault [_a, -1]
    };

    if (_mode == "find") exitWith {
        _t = "";
        if ((_a isEqualType 0) && {_a > 0}) then {
            _m = uiNamespace getVariable ["EEM_keysTable", 0];
            if (!(_m isEqualType createHashMap)) then { _m = ["load"] call EEM_fnc_keys; };
            { if ((_t == "") && {(_m getOrDefault [_x, -1]) isEqualTo _a}) then { _t = _x; }; } forEach _ids;
        };
        _t
    };

    if ((_mode == "check") || {(_mode == "set")}) exitWith {
        _v = ["ok", ""];
        _s = ["split", _b] call EEM_fnc_keys;
        if (!(_a in _ids)) then { _v = ["unknown", str _a]; };
        if (((_v select 0) == "ok") && {!(_b isEqualTo -1)}) then {
            if (((count _s) != 4) || {((_s select 0) in _mods)}) then {
                _v = ["invalid", str _b];
            } else {
                if (!(((_s select 1) isEqualTo true) || {((_s select 2) isEqualTo true)} || {((_s select 3) isEqualTo true)})) then { _v = ["needMod", ""]; };
            };
        };
        if (((_v select 0) == "ok") && {!(_b isEqualTo -1)}) then {
            // Eden's essential keys are refused, the other Eden keys only named; another EEM action
            // on the same keys is a conflict.
            _c = _b;
            _res = "";
            _ed = "";
            {
                if (((_x select 0) == _c) && {(_x select 2) isEqualTo true} && {_res == ""}) then { _res = _x select 1; };
                if (((_x select 0) == _c) && {!((_x select 2) isEqualTo true)} && {_ed == ""}) then { _ed = _x select 1; };
            } forEach (["eden"] call EEM_fnc_keys);
            _t = ["find", _b] call EEM_fnc_keys;
            if (_res != "") then {
                _v = ["reserved", _res];
            } else {
                if ((_t != "") && {_t != _a}) then {
                    _v = ["conflict", _t];
                } else {
                    if (_ed != "") then { _v = ["eden", _ed]; };
                };
            };
        };
        if ((_mode == "set") && {((_v select 0) in ["ok", "eden"])}) then {
            _c = (_defs select (_ids find _a)) select 1;
            _s = profileNamespace getVariable ["EEM_keys", []];
            if (!(_s isEqualType [])) then { _s = []; };
            _s = _s select { !((_x isEqualType []) && {(count _x) == 2} && {(_x select 0) isEqualTo _a}) };
            if (!(_b isEqualTo _c)) then { _s pushBack [_a, _b]; };
            if ((count _s) == 0) then { profileNamespace setVariable ["EEM_keys", nil]; } else { profileNamespace setVariable ["EEM_keys", _s]; };
            saveProfileNamespace;
            ["load"] call EEM_fnc_keys;
            ["menu"] call EEM_fnc_keys;
            diag_log text format ["[EEM] keys: %1 set to %2 (%3, %4)", _a, _b, ["text", _b] call EEM_fnc_keys, _v select 0];
        };
        if ((_mode == "set") && {!((_v select 0) in ["ok", "eden"])}) then {
            diag_log text format ["[EEM] keys: %1 not set to %2: %3 %4", _a, _b, _v select 0, _v select 1];
        };
        _v
    };

    if (_mode == "reset") exitWith {
        profileNamespace setVariable ["EEM_keys", nil];
        saveProfileNamespace;
        ["load"] call EEM_fnc_keys;
        ["menu"] call EEM_fnc_keys;
        diag_log "[EEM] keys: every shortcut back on its default";
        true
    };

    // CT_EDIT (2): an edit box. The command line, the dock's prompts and Eden's own search fields.
    if (_mode == "typing") exitWith { _a in [2] };

    if (_mode == "fire") exitWith {
        uiNamespace setVariable ["EEM_keysLast", [_a, diag_frameNo]];
        _i = (uiNamespace getVariable ["EEM_keysDry", false]) isEqualTo true;
        diag_log text format ["[EEM] keys: %1 by its shortcut%2", _a, ["", " (dry run: the autotest)"] select _i];
        if (!_i) then {
            switch (_a) do {
                case "toggle": { ["toggle"] call EEM_fnc_dockAct; };
                case "saveNow": { ["saveNow"] call EEM_fnc_dockAct; };
                case "history": { ["tab2"] call EEM_fnc_dockAct; };
                case "mine": { ["mine"] call EEM_fnc_dockAct; };
                case "mergeMine": { ["mergeMine"] call EEM_fnc_dockAct; };
                case "exportHistory": { ["exportHistory"] call EEM_fnc_dockAct; };
                case "ping": { ["cursor"] call EEM_fnc_pingPlace; };
                default { diag_log text format ["[EEM] keys: fire %1 refused, no such action", _a]; };
            };
        };
        _a in _ids
    };

    if (_mode == "menuText") exitWith {
        _t = [_a] call EEM_fnc_tr;
        _i = _defs findIf { (_x select 3) isEqualTo _a };
        if (_i >= 0) then {
            _c = ["get", (_defs select _i) select 0] call EEM_fnc_keys;
            if (_c > 0) then { _t = ["keys.menu", _t, ["text", _c] call EEM_fnc_keys] call EEM_fnc_tr; };
        };
        _t
    };

    if (_mode == "menu") exitWith {
        _i = 0;
        if (!isNull (findDisplay 313)) then { _i = [findDisplay 313] call EEM_fnc_uiMenuLabels; } else { diag_log "[EEM] keys: no Eden display, menu not repainted"; };
        _i
    };

    diag_log text format ["[EEM] keys: unknown mode %1", _mode];
    false
