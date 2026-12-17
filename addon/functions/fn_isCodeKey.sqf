    // Whether an attribute name carries SQF text (covered by the allowInit code gate).
    //   [name] call EEM_fnc_isCodeKey           ->  bool, the server's is_code_key verdict
    //   [name, section] call EEM_fnc_isCodeKey  ->  the same, except Arma's own loading-screen texts
    //                                               (OnLoadMission, onLoadName, onLoadIntro) under
    //                                               section Scenario, which are text (mission_attr_code)
    // The SAME rule as is_code_key in server-rs/src/protocol.rs, word for word: the shared list
    // tests/fixtures/code_keys.json is run through both (server: code_keys_match_fixture; game:
    // AT395, from the table tools/gen_codekeys.cjs writes, kept in step by its --check).
    // The name ("x." / "a." prefix dropped) is cut into lowercase words: anything that is not an
    // ASCII letter separates (_ . digits), and inside letters a word starts at an uppercase letter
    // after a lowercase one ("unitInit") or between an uppercase one and a lowercase one ("ENHOnLoad"
    // is ENH, On, Load). A word is code when it is one of the code words, or starts with an event
    // word ("oneachframe"); an "on" also counts glued to the word after it ("onLoad" is on + load).
    // So "unitInit", "init2" and "Scenario.onLoad" are code, "description" and "online" are not.
    params [["_name", "", [""]], ["_section", "", [""]]];
    private _n = _name;
    if ((_n select [0, 2]) in ["x.", "a."]) then { _n = _n select [2]; };
    private _low = toLower _n;
    if (((toLower _section) == "scenario") && {_low in ["onloadmission", "onloadname", "onloadintro"]}) exitWith { false };
    if (_low in ["onactivation", "ondeactivation"]) exitWith { true };
    // 3den Enhanced's event handler attributes: code editors with no code word in the name.
    if (((_low find "enh_eventhandlers_") == 0) || {(_low find "enh_missioneventhandlers_") == 0}) exitWith { true };
    // CBA modules compile these attributes as SQF.
    private _cbaEnd = ["_attackposition", "_defendposition", "_patrolposition", "_timeout", "_executablecode"] findIf {
        ((count _low) >= (count _x)) && {(_low select [(count _low) - (count _x)]) isEqualTo _x}
    };
    if (((_low find "cba_module") == 0) && {_cbaEnd >= 0}) exitWith { true };
    // The words.
    private _ch = toArray _n;
    private _words = [];
    private _cur = [];
    for "_i" from 0 to ((count _ch) - 1) do {
        private _c = _ch select _i;
        private _up = (_c >= 65) && {_c <= 90};
        private _lo = (_c >= 97) && {_c <= 122};
        if (!(_up || _lo)) then {
            if ((count _cur) > 0) then { _words pushBack (toLower (toString _cur)); _cur = []; };
        } else {
            if (_up && {_i > 0}) then {
                private _p = _ch select (_i - 1);
                private _pLo = (_p >= 97) && {_p <= 122};
                private _pUp = (_p >= 65) && {_p <= 90};
                private _nx = _ch param [_i + 1, 0];
                private _nLo = (_nx >= 97) && {_nx <= 122};
                if ((_pLo || {_pUp && _nLo}) && {(count _cur) > 0}) then { _words pushBack (toLower (toString _cur)); _cur = []; };
            };
            _cur pushBack _c;
        };
    };
    if ((count _cur) > 0) then { _words pushBack (toLower (toString _cur)); };
    private _isWord = {
        params ["_w"];
        (_w in ["init", "condition", "statement", "statements", "script", "scripts", "expression", "code"])
            || {(["onplace", "oncreate", "onload", "ontimer", "oneach", "onactivation", "ondeactivation"] findIf { (_w find _x) == 0 }) >= 0}
    };
    private _hit = false;
    {
        if ([_x] call _isWord) then { _hit = true; };
        if ((!_hit) && {_x == "on"} && {(_forEachIndex + 1) < (count _words)}) then {
            if ([("on" + (_words select (_forEachIndex + 1)))] call _isWord) then { _hit = true; };
        };
    } forEach _words;
    _hit
