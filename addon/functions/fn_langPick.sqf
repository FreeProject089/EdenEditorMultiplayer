    // The pure part of fn_langResolve, so the precedence can be tested without a launch intent
    // or another game language (AT148):
    //   [intentLang, preference, gameLanguage] call EEM_fnc_langPick  ->  [code, why]
    // intentLang: "" or a code (the launcher's setting, AGENTS.md 4.25); preference: "auto" or a
    // code (profile EEM_langPref); gameLanguage: what `language` returns ("French").
    // why: "intent", "preference", "game" or "fallback" (English). Unknown codes count as "".
    if ((count _this) < 3) exitWith {
        diag_log "[EEM] langPick: needs [intentLang, preference, gameLanguage], English used";
        ["en", "fallback"]
    };
    private _il = _this select 0;
    private _pref = _this select 1;
    private _g = _this select 2;
    if (!(_il isEqualType "")) then { _il = ""; };
    if (!(_pref isEqualType "")) then { _pref = "auto"; };
    if (!(_g isEqualType "")) then { _g = ""; };
    private _list = [] call EEM_fnc_langList;
    private _codes = _list apply { _x select 0 };
    private _out = ["en", "fallback"];
    private _gl = "";
    {
        if ((toLower (_x select 2)) == (toLower _g)) then { _gl = _x select 0; };
    } forEach _list;
    if (_gl != "") then { _out = [_gl, "game"]; };
    if ((_pref != "auto") && {_pref in _codes}) then { _out = [_pref, "preference"]; };
    if (_il in _codes) then { _out = [_il, "intent"]; };
    _out
