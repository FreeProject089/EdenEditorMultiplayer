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

    private _status = "no answer from the launcher";
    if (_res isEqualType []) then { if ((count _res) > 0) then { _status = toString (_res select 0); }; };
    if (_res isEqualType "") then { _status = _res; };

    diag_log text format ["[EEM] docs.open %1 -> %2", _doc, _status];
    if (_status != "" && {_status != "no answer from the launcher"}) then {
        systemChat format ["[EEM] documentation opened in the launcher (%1)", _doc];
    } else {
        systemChat format ["[EEM] launcher not reachable. Docs: docs\%1.md in the repository", _doc];
    };
