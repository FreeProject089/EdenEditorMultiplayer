    // Sets the language preference and applies it at once, without a restart.
    //   ["fr"] call EEM_fnc_langSet      ->  the new EEM_lang
    //   ["auto"] call EEM_fnc_langSet    ->  follow the game language again
    // Stored in profileNamespace (EEM_langPref), then fn_langResolve and fn_langApply.
    params [["_c", "auto", [""]]];
    private _codes = ([] call EEM_fnc_langList) apply { _x select 0 };
    if ((_c != "auto") && {!(_c in _codes)}) exitWith {
        diag_log text format ["[EEM] langSet: unknown language %1, preference unchanged", _c];
        missionNamespace getVariable ["EEM_lang", "en"]
    };
    profileNamespace setVariable ["EEM_langPref", _c];
    saveProfileNamespace;
    private _l = [] call EEM_fnc_langResolve;
    private _n = [] call EEM_fnc_langApply;
    diag_log text format ["[EEM] langSet: preference=%1 -> EEM_lang=%2, %3 texts re-applied", _c, _l, _n];
    _l
