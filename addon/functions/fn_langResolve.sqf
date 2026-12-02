    // Sets EEM_lang, the language of the EEM interface. The ONE place that decides it.
    //   [] call EEM_fnc_langResolve  ->  "en" | "fr" | ...
    // Order (fn_langPick): the launch intent's "lang" (the app's setting, AGENTS.md 4.25), the
    // profile preference EEM_langPref ("auto" = follow the game), the game language, English.
    // An intent "lang" is taken once per intent and stored as the new preference, so a change
    // made later in the game is not undone by the next world start. A solo start without
    // "Open Eden directly" writes no intent: the preference alone decides then.
    // Called by fn_preInit (every world start, Eden preview included), fn_mainButton after the
    // intent is read, fn_dockLayout and fn_langSet.
    private _i = uiNamespace getVariable ["EEM_intent", createHashMap];
    if (!(_i isEqualType createHashMap)) then { _i = createHashMap; };
    private _il = _i getOrDefault ["lang", ""];
    if (!(_il isEqualType "")) then { _il = ""; };
    private _codes = ([] call EEM_fnc_langList) apply { _x select 0 };
    if ((_il != "") && {!(_il in _codes)}) then {
        diag_log text format ["[EEM] lang: launch intent lang %1 is unknown, ignored (follow the game)", _il];
        _il = "";
    };
    // One intent is applied once: its text form is the stamp (uiNamespace survives a preview).
    private _stamp = str _i;
    if ((uiNamespace getVariable ["EEM_langIntentSeen", ""]) isEqualTo _stamp) then { _il = ""; };
    if (_il != "") then {
        uiNamespace setVariable ["EEM_langIntentSeen", _stamp];
        profileNamespace setVariable ["EEM_langPref", _il];
        saveProfileNamespace;
        diag_log text format ["[EEM] lang: the launch intent asks %1, stored as the preference", _il];
    };
    private _pref = profileNamespace getVariable ["EEM_langPref", "auto"];
    if (!(_pref isEqualType "")) then { _pref = "auto"; };
    if ((_pref != "auto") && {!(_pref in _codes)}) then {
        diag_log text format ["[EEM] lang: unknown preference %1 ignored, following the game", _pref];
        _pref = "auto";
    };
    private _g = language;
    private _r = [_il, _pref, _g] call EEM_fnc_langPick;
    private _lang = _r select 0;
    private _old = missionNamespace getVariable ["EEM_lang", ""];
    missionNamespace setVariable ["EEM_lang", _lang];
    if (!(_old isEqualTo _lang)) then {
        diag_log text format ["[EEM] lang: EEM_lang=%1 (from %2; preference=%3 game=%4 intent=%5)", _lang, _r select 1, _pref, _g, _i getOrDefault ["lang", ""]];
    };
    _lang
