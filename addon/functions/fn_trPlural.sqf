    // A count in the player's language:
    //   ["dock.people", 3, 3] call EEM_fnc_trPlural  ->  "3 members" / "3 membres"
    // Picks <key>.one or <key>.other by the plural rule of EEM_lang (fn_langList: English singular
    // for 1 only, French for 0 and 1), then formats with the arguments after the count (pass the
    // count again where the text shows it). The app does the same with Intl.PluralRules.
    if ((count _this) < 2) exitWith { diag_log "[EEM] trPlural: needs [key, count, args...]"; "" };
    private _key = _this select 0;
    private _n = _this select 1;
    if (!(_n isEqualType 0)) then { _n = 0; };
    private _lang = missionNamespace getVariable ["EEM_lang", "en"];
    private _rule = "one";
    {
        if ((_x select 0) isEqualTo _lang) then { _rule = _x select 3; };
    } forEach ([] call EEM_fnc_langList);
    private _one = (_n == 1);
    if (_rule == "fr") then { _one = (abs _n) < 2; };
    if (_rule == "none") then { _one = false; };
    private _k = _key + ".other";
    if (_one) then { _k = _key + ".one"; };
    ([_k] + (_this select [2])) call EEM_fnc_tr
