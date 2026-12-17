    // A click on the setup screen.
    //   [key, value] call EEM_fnc_setupAct  ->  bool    key: lang, side, width, copy, codePriv, codePub, continue
    // The language applies at once so the screen reads in it; the rest waits for Continue.
    if ((count _this) < 2) exitWith { diag_log "[EEM] setupAct: needs [key, value]"; false };
    private _k = _this select 0;
    private _v = _this select 1;
    private _c = uiNamespace getVariable ["EEM_suChoice", createHashMap];
    private _d = uiNamespace getVariable ["EEM_suDisplay", displayNull];
    if (_k == "continue") exitWith {
        private _n = "";
        if (!isNull _d) then { _n = trim (ctrlText (_d displayCtrl 314183)); };
        _c set ["name", _n];
        private _r = [_c, false] call EEM_fnc_setupApply;
        if (_r isEqualTo true) then {
            if (!isNull _d) then { _d closeDisplay 1; };
            if (is3DEN) then { [(["dock.su.done"] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
            // The licence notice waited for the setup; now it may come (once).
            [] spawn { uiSleep 0.2; ["maybe", "setup"] call EEM_fnc_licenceNotice; };
        };
        _r
    };
    if (!(_k in ["lang", "side", "width", "copy", "codePriv", "codePub"])) exitWith { diag_log text format ["[EEM] setupAct: unknown key %1", _k]; false };
    // "next" (the language button): from Auto it fixes the language shown now, then steps through
    // fn_langList, so it works for any number of languages.
    private _codes = ([] call EEM_fnc_langList) apply { _x select 0 };
    private _was = _c getOrDefault ["lang", "auto"];
    private _i = _codes find _was;
    if ((_k == "lang") && {_v == "next"} && {_i < 0}) then { _v = missionNamespace getVariable ["EEM_lang", "en"]; };
    if ((_k == "lang") && {_v == "next"} && {_i >= 0}) then { _v = _codes select ((_i + 1) mod (count _codes)); };
    _c set [_k, _v];
    uiNamespace setVariable ["EEM_suChoice", _c];
    if (_k == "lang") then { [_v] call EEM_fnc_langSet; };
    diag_log text format ["[EEM] setupAct: %1 = %2", _k, _v];
    [] call EEM_fnc_setupRefresh;
    true
