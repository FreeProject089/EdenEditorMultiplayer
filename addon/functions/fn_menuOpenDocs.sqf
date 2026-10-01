    // "Open the documentation" from inside Eden.
    //
    // Arma cannot open a browser, so there is no way to display a markdown file
    // in-game. Rather than a button that silently does nothing -- the exact
    // defect this dialog was rebuilt to remove -- it asks the extension to open
    // the doc in the EEM launcher, and ALWAYS tells the user where the file is
    // so there is a manual fallback.
    private _doc = "REFERENCE";

    private _body = format ['{"v":1,"kind":"docs.open","doc":"%1"}', _doc];
    private _res = "EEM" callExtension ["docs.open", [_doc]];

    // The extension answers with an array of strings; the first one is the
    // status. It used to be read as `toString (_res select 0)`, which is a
    // command applied to an if-expression, and the engine answered "tostring:
    // Type Chaine, Tableau,code attendu" - the same family as every other
    // command-as-expression shape in this file's history. The value is already
    // the string we want, so nothing needs converting.
    //
    // The unused `_body` above is a leftover: docs.open is an extension verb,
    // not a protocol message, and the JSON never went anywhere. tools/
    // check_protocol_kinds.cjs excludes it explicitly for that reason.
    private _status = "no answer from the launcher";
    if (_res isEqualType []) then {
        if ((count _res) > 0) then {
            _status = _res select 0;
        };
    };
    if (_res isEqualType "") then {
        _status = _res;
    };

    diag_log text format ["[EEM] docs.open %1 -> %2", _doc, _status];
    if (_status != "" && {_status != "no answer from the launcher"}) then {
        [(["msg.docsOpened", _doc] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    } else {
        [(["msg.docsUnavailable", _doc] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };
