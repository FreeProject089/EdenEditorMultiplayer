    // What the Addons window does (RscDisplayEEMAddons, made by tools/gen_dock.cjs).
    //   [mode, arg] call EEM_fnc_addonsAct  ->  bool (done, or started)
    // modes: "check" read the folder again | "add" copy or unpack the path typed in the box |
    //        "open" Explorer on the folder | "select" (arg: list index) | "toggle" switch the selected
    //        addon's sheet on or off on this PC | "trust" this PC's yes to the selected addon's code,
    //        asked twice (the second click is the yes, the question names the addon and its authors) |
    //        "answer" (arg: the parsed addons.status object) fill the list.
    // The disk work is the extension's (addons.* in eem_extension.cpp, a worker thread); this side
    // asks, then polls from a scheduled loop with uiSleep (AGENTS.md 4.27). Nothing is downloaded.
    if ((count _this) < 1) exitWith { diag_log "[EEM] addonsAct: needs [mode]"; false };
    private _mode = _this select 0;
    private _arg = _this param [1, ""];
    private _d = uiNamespace getVariable ["EEM_addonsDisplay", displayNull];
    private _res = [];
    private _out = "";
    private _p = "";
    private _rows = [];
    private _row = createHashMap;
    private _i = -1;
    private _lb = controlNull;
    private _crows = [];
    private _scan = createHashMap;
    private _dirs = [];
    private _rec = createHashMap;
    private _ans = createHashMap;
    private _add = createHashMap;
    private _st = "";
    private _sel = -1;
    private _pend = "";
    private _on = true;
    private _status = {
        params ["_t"];
        private _dd = uiNamespace getVariable ["EEM_addonsDisplay", displayNull];
        if (!isNull _dd) then { (_dd displayCtrl 314321) ctrlSetText _t; };
    };
    if (isNull _d) exitWith { diag_log text format ["[EEM] addonsAct: %1 ignored, the Addons window is closed", _mode]; false };

    if (_mode in ["check", "add"]) exitWith {
        if (_mode == "add") then {
            _p = ctrlText (_d displayCtrl 314319);
            _res = "EEM" callExtension ["addons.add", [_p]];
        } else {
            _res = "EEM" callExtension ["addons.check", []];
        };
        if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
        diag_log text format ["[EEM] addonsAct: %1 -> %2", _mode, _out];
        if (_out == "") exitWith { [(["addons.status.noExt"] call EEM_fnc_tr)] call _status; false };
        if (_out == "error:bad-path") exitWith { [(["addons.status.badPath"] call EEM_fnc_tr)] call _status; false };
        if (_out == "error:busy") exitWith { [(["addons.status.busy"] call EEM_fnc_tr)] call _status; false };
        if (_out == "error:preview") exitWith { [(["addons.status.preview"] call EEM_fnc_tr)] call _status; false };
        // Neither ok nor error: an older DLL answering its usage line to a command it does not know.
        if (((_out select [0, 2]) != "ok") && {(_out select [0, 6]) != "error:"}) exitWith { [(["addons.status.noExt"] call EEM_fnc_tr)] call _status; false };
        if ((_out select [0, 2]) != "ok") exitWith { [(["addons.status.fail", _out] call EEM_fnc_tr)] call _status; false };
        [(["addons.status.running"] call EEM_fnc_tr)] call _status;
        // One poll loop per request; the worker answers in well under a second for a few folders.
        [] spawn {
            private _t0 = diag_tickTime;
            private _r = [];
            private _s = "running";
            private _a = nil;
            while {_s == "running"} do {
                uiSleep 0.25;
                if (isNull (uiNamespace getVariable ["EEM_addonsDisplay", displayNull])) exitWith { diag_log "[EEM] addonsAct: window closed while the folder was read"; };
                if ((diag_tickTime - _t0) > 120) exitWith { diag_log "[EEM] addonsAct: no answer after 120 s"; _s = "timeout"; };
                _r = "EEM" callExtension ["addons.status", []];
                _s = "";
                if ((_r isEqualType []) && {(count _r) > 0}) then { _s = _r select 0; };
            };
            if ((_s select [0, 5]) == "done|") then {
                _a = [(_s select [5])] call EEM_fnc_jsonParse;
                if (isNil "_a") then { diag_log "[EEM] addonsAct: the answer is not JSON"; _a = createHashMap; };
                ["answer", _a] call EEM_fnc_addonsAct;
            } else {
                diag_log text format ["[EEM] addonsAct: the read ended with %1", _s];
                if (!isNull (uiNamespace getVariable ["EEM_addonsDisplay", displayNull])) then {
                    ((uiNamespace getVariable ["EEM_addonsDisplay", displayNull]) displayCtrl 314321) ctrlSetText (["addons.status.fail", _s] call EEM_fnc_tr);
                };
            };
        };
        true
    };

    if (_mode == "open") exitWith {
        _res = "EEM" callExtension ["addons.open", []];
        if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
        diag_log text format ["[EEM] addonsAct: open folder -> %1", _out];
        // Said as it is: Explorer opened, or it did not (AGENTS.md 4.21).
        if ((_out != "ok") && {(_out select [0, 6]) != "error:"}) exitWith { [(["addons.status.noExt"] call EEM_fnc_tr)] call _status; false };
        [([["addons.status.openFail", _out] call EEM_fnc_tr, ["addons.status.opened"] call EEM_fnc_tr] select (_out == "ok"))] call _status;
        _out == "ok"
    };

    if (_mode == "answer") exitWith {
        _ans = _arg;
        if (!(_ans isEqualType createHashMap)) then { _ans = createHashMap; };
        uiNamespace setVariable ["EEM_addonsAnswer", _ans];
        (_d displayCtrl 314314) ctrlSetText (["addons.dir", _ans getOrDefault ["dir", "?"]] call EEM_fnc_tr);
        // The mods this game runs: last part of each folder, lower case.
        { _dirs pushBack (toLower ((((_x select 1) splitString "\/") param [((count ((_x select 1) splitString "\/")) - 1), ""]))); } forEach getLoadedModsInfo;
        _crows = +(call EEM_fnc_compatList);
        _scan = [] call EEM_fnc_compatScan;
        {
            _rec = _scan getOrDefault [(toLower (_x getOrDefault ["addon", ""])), createHashMap];
            _x set ["trusted", ((count _rec) > 0) && {["get", _rec] call EEM_fnc_addonTrust}];
        } forEach _crows;
        _rows = [_ans, _dirs, _crows] call EEM_fnc_addonRows;
        uiNamespace setVariable ["EEM_addonsRows", _rows];
        uiNamespace setVariable ["EEM_addonsPending", ""];
        _lb = _d displayCtrl 314315;
        _sel = lbCurSel _lb;
        lbClear _lb;
        { _lb lbAdd (_x get "line"); } forEach _rows;
        _add = _ans getOrDefault ["add", createHashMap];
        _st = ["addons.status.done", count _rows] call EEM_fnc_tr;
        if (((_ans getOrDefault ["hasAdd", false]) isEqualTo true) && {_add isEqualType createHashMap}) then {
            if ((_add getOrDefault ["ok", false]) isEqualTo true) then {
                _st = ["addons.status.added", _add getOrDefault ["folder", "?"]] call EEM_fnc_tr;
                (_d displayCtrl 314319) ctrlSetText "";
            } else {
                _st = ["addons.status.addRefused", _add getOrDefault ["folder", "?"], ["reason", _add getOrDefault ["reason", "io"]] call EEM_fnc_addonRows] call EEM_fnc_tr;
            };
        };
        if ((_ans getOrDefault ["more", 0]) isEqualType 0 && {(_ans getOrDefault ["more", 0]) > 0}) then { _st = _st + " " + (["addons.status.more", _ans get "more"] call EEM_fnc_tr); };
        if ((count _rows) == 0) then { _st = ["addons.status.empty"] call EEM_fnc_tr; };
        [_st] call _status;
        diag_log text format ["[EEM] addonsAct: %1 row(s) listed", count _rows];
        if ((count _rows) > 0) then { _lb lbSetCurSel ([0, _sel] select ((_sel >= 0) && {_sel < (count _rows)})); } else { ["select", -1] call EEM_fnc_addonsAct; };
        true
    };

    _rows = uiNamespace getVariable ["EEM_addonsRows", []];
    _sel = lbCurSel (_d displayCtrl 314315);
    if ((_mode == "select") && {_arg isEqualType 0}) then { _sel = _arg; };
    if ((_sel >= 0) && {_sel < (count _rows)}) then { _row = _rows select _sel; };

    if (_mode == "select") exitWith {
        uiNamespace setVariable ["EEM_addonsPending", ""];
        (_d displayCtrl 314316) ctrlSetText (_row getOrDefault ["detail", ""]);
        // The switch exists only for a sheet this game loaded; the yes only for code waiting for it.
        (_d displayCtrl 314317) ctrlEnable ((_row getOrDefault ["sheet", ""]) != "");
        (_d displayCtrl 314317) ctrlSetText ([(["addons.btn.off"] call EEM_fnc_tr), (["addons.btn.on"] call EEM_fnc_tr)] select ((_row getOrDefault ["state", ""]) == "off"));
        _on = (_row getOrDefault ["state", ""]) == "waitYes";
        _crows = (uiNamespace getVariable ["EEM_compatMods", []]) select { (_x getOrDefault ["id", ""]) isEqualTo (_row getOrDefault ["sheet", "-"]) };
        _p = "";
        if ((count _crows) > 0) then { _p = ["", "untrust"] select (((_crows select 0) getOrDefault ["carriesCode", false]) isEqualTo true && {!(((_crows select 0) getOrDefault ["reviewed", false]) isEqualTo true)} && {!_on}); };
        (_d displayCtrl 314318) ctrlEnable (_on || {_p == "untrust"});
        (_d displayCtrl 314318) ctrlSetText ([(["addons.btn.trust"] call EEM_fnc_tr), (["addons.btn.untrust"] call EEM_fnc_tr)] select (_p == "untrust"));
        true
    };

    if ((count _row) == 0) exitWith { diag_log text format ["[EEM] addonsAct: %1 with nothing selected", _mode]; false };

    if (_mode == "toggle") exitWith {
        if ((_row get "sheet") == "") exitWith { diag_log "[EEM] addonsAct: toggle on an addon this game did not load"; false };
        _on = (_row get "state") == "off";
        [(_row get "sheet"), _on] call EEM_fnc_compatAddonSet;
        diag_log text format ["[EEM] addonsAct: %1 switched %2 on this PC", _row get "sheet", ["off", "on"] select _on];
        ["answer", uiNamespace getVariable ["EEM_addonsAnswer", createHashMap]] call EEM_fnc_addonsAct;
        true
    };

    if (_mode == "trust") exitWith {
        _scan = [] call EEM_fnc_compatScan;
        _crows = (uiNamespace getVariable ["EEM_compatMods", []]) select { (_x getOrDefault ["id", ""]) isEqualTo (_row get "sheet") };
        if ((count _crows) == 0) exitWith { diag_log "[EEM] addonsAct: trust on an addon whose sheet is not loaded"; false };
        _rec = _scan getOrDefault [(toLower ((_crows select 0) getOrDefault ["addon", ""])), createHashMap];
        if ((count _rec) == 0) exitWith { diag_log "[EEM] addonsAct: trust, the sheet record is missing"; false };
        // Taking a yes back needs no question.
        if ((_row get "state") != "waitYes") exitWith {
            ["set", _rec, false] call EEM_fnc_addonTrust;
            ["answer", uiNamespace getVariable ["EEM_addonsAnswer", createHashMap]] call EEM_fnc_addonsAct;
            true
        };
        _pend = uiNamespace getVariable ["EEM_addonsPending", ""];
        if (_pend != (_row get "sheet")) exitWith {
            uiNamespace setVariable ["EEM_addonsPending", _row get "sheet"];
            (_d displayCtrl 314316) ctrlSetText (["addons.trustAsk", _row get "name", [(_row get "authors"), (["addons.detail.unknownAuthor"] call EEM_fnc_tr)] select ((_row get "authors") == "")] call EEM_fnc_tr);
            (_d displayCtrl 314318) ctrlSetText (["addons.btn.trustYes"] call EEM_fnc_tr);
            diag_log text format ["[EEM] addonsAct: asked for this PC's yes to the code of %1", _row get "sheet"];
            true
        };
        ["set", _rec, true] call EEM_fnc_addonTrust;
        ["answer", uiNamespace getVariable ["EEM_addonsAnswer", createHashMap]] call EEM_fnc_addonsAct;
        [(["addons.trustDone", _row get "name"] call EEM_fnc_tr)] call _status;
        true
    };
    diag_log text format ["[EEM] addonsAct: unknown mode %1", _mode];
    false
