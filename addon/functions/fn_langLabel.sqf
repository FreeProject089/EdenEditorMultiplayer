    // Label of the language switch (dock Setup, main-menu EEM screen):
    //   [] call EEM_fnc_langLabel      ->  "Language: Auto (English)" / "Langue : Français"
    //   [true] call EEM_fnc_langLabel  ->  "Language: Auto" (short, for the main-menu screen)
    // The language names are each language's own name (fn_langList), never translated; a partial
    // translation carries its percentage: "Deutsch (85%)".
    private _pref = profileNamespace getVariable ["EEM_langPref", "auto"];
    if (!(_pref isEqualType "")) then { _pref = "auto"; };
    private _cur = missionNamespace getVariable ["EEM_lang", "en"];
    private _name = _cur;
    {
        if ((_x select 0) isEqualTo _cur) then { _name = _x select 1; };
        if (((_x select 0) isEqualTo _cur) && {(count _x) > 4} && {(_x select 4) < 100}) then { _name = _name + " (" + str (_x select 4) + "%)"; };
    } forEach ([] call EEM_fnc_langList);
    private _v = _name;
    if (_pref == "auto") then { _v = ["lang.auto", _name] call EEM_fnc_tr; };
    if ((_pref == "auto") && {(_this param [0, false]) isEqualTo true}) then { _v = ["lang.autoShort"] call EEM_fnc_tr; };
    ["lang.label", _v] call EEM_fnc_tr
