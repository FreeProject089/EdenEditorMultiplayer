    // The answer area of the command line card (Settings > Command line, listbox 314261): the
    // command typed, echoed on one line ("> help"), then everything said about it, wrapped to the
    // card's width, one colour per line by type, kept until the next command. Also the command
    // history behind Up / Down in the edit box (313930), and Enter there runs the line.
    //   ["begin", line]          -> true   fn_dockCmd, before it runs a line: new answer, history
    //   ["end"]                  -> true   fn_dockCmd, after: nothing said -> a neutral line
    //   ["catch", text, type]    -> true when the text belongs to the area (fn_dockNote: no toast then)
    //   ["add", text, type]      -> true   one more answer line, footer untouched (help groups)
    //   ["pend", action]         -> true   fn_dockCall: a server verdict for this command is awaited
    //   ["tap"]                  -> true   fn_dockTap, on a reply kind: notes of this frame land here
    //   ["paint"]                -> true   fn_dockRefresh: (re)fill the listbox when something changed
    //   ["key", [ctrl, dik, shift, ctrl, alt]] -> true when the key was the area's (onKeyDown of 313930)
    //   ["wrap", text, chars]    -> rows   word wrap, continuation rows indented
    //   ["rows"]                 -> chars  per row the listbox holds now (the test reads it)
    // State, all in uiNamespace so it outlives a dock refresh, a tab change and a preview (4.26):
    //   EEM_cmdOut [line, [[text, type], ...]], EEM_cmdRev (bumped on change), EEM_cmdCtx (tick of
    //   the running command), EEM_cmdPend [action, tick], EEM_cmdTapFrame, EEM_cmdHist, EEM_cmdHistAt.
    // A listbox, not a static in a scrolled group: it scrolls by itself, colours each line and needs
    // no measured text height. The wrap estimates 0.52 em per character, the model of
    // tools/dock_geometry.cjs, so a line can end early but is never cut.
    params [["_mode", "", [""]], ["_a", ""], ["_b", 0]];
    private _out = uiNamespace getVariable ["EEM_cmdOut", ["", []]];
    if (!(_out isEqualType []) || {(count _out) != 2}) then { _out = ["", []]; };
    private _c = controlNull;
    private _t = "";
    private _k = 0;
    private _n = 0;
    private _w = [];
    private _rows = [];
    private _cur = "";
    private _hist = uiNamespace getVariable ["EEM_cmdHist", []];
    if (!(_hist isEqualType [])) then { _hist = []; };
    private _at = uiNamespace getVariable ["EEM_cmdHistAt", count _hist];
    if (!(_at isEqualType 0)) then { _at = count _hist; };
    private _ctx = uiNamespace getVariable ["EEM_cmdCtx", -1];
    if (!(_ctx isEqualType 0)) then { _ctx = -1; };
    private _pend = uiNamespace getVariable ["EEM_cmdPend", []];
    if (!(_pend isEqualType [])) then { _pend = []; };
    private _rev = uiNamespace getVariable ["EEM_cmdRev", 0];
    if (!(_rev isEqualType 0)) then { _rev = 0; };

    if (_mode == "begin") exitWith {
        if (!(_a isEqualType "")) then { _a = ""; };
        uiNamespace setVariable ["EEM_cmdOut", [_a, []]];
        uiNamespace setVariable ["EEM_cmdRev", _rev + 1];
        uiNamespace setVariable ["EEM_cmdCtx", diag_tickTime];
        uiNamespace setVariable ["EEM_cmdPend", []];
        // The same line twice in a row is kept once; twenty lines are plenty to scroll back.
        if ((_a != "") && {!((_hist param [(count _hist) - 1, ""]) isEqualTo _a)}) then { _hist pushBack _a; };
        if ((count _hist) > 20) then { _hist deleteRange [0, (count _hist) - 20]; };
        uiNamespace setVariable ["EEM_cmdHist", _hist];
        uiNamespace setVariable ["EEM_cmdHistAt", count _hist];
        true
    };

    if (_mode == "end") exitWith {
        // who, open, versions... switch the page and say nothing: the area still answers.
        if ((count (_out select 1)) == 0) then { [(["cmd.ran"] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
        uiNamespace setVariable ["EEM_cmdCtx", -1];
        ["paint"] call EEM_fnc_cmdOut;
        true
    };

    if (_mode == "add") exitWith {
        if (!(_a isEqualType "") || {_a == ""}) then {
            diag_log "[EEM] cmdOut: add without a text, nothing added";
        } else {
            if (!(_b isEqualType 0) || {!(_b in [0, 1, 2])}) then { _b = 0; };
            (_out select 1) pushBack [_a, _b];
            // A runaway answer (a long server error list) stays readable: the last 60 entries.
            if ((count (_out select 1)) > 60) then { (_out select 1) deleteAt 0; };
            uiNamespace setVariable ["EEM_cmdOut", _out];
            uiNamespace setVariable ["EEM_cmdRev", _rev + 1];
            // While the command runs, "end" paints once; a later server answer paints now.
            if (!((_ctx >= 0) && {(diag_tickTime - _ctx) < 2})) then { ["paint"] call EEM_fnc_cmdOut; };
        };
        true
    };

    if (_mode == "catch") exitWith {
        // While a typed command runs (2 s at most, should its script die half-way), and in the
        // frame where the server's reply to it is handled (fn_dockTap "tap"), the note is its answer.
        _n = 0;
        if ((_ctx >= 0) && {(diag_tickTime - _ctx) < 2}) then { _n = 1; };
        if ((_n == 0) && {(count _pend) == 2} && {(diag_tickTime - (_pend select 1)) < 15} && {(uiNamespace getVariable ["EEM_cmdTapFrame", -1]) isEqualTo diag_frameNo}) then {
            _n = 2;
            uiNamespace setVariable ["EEM_cmdPend", []];
        };
        if (_n > 0) then { ["add", _a, _b] call EEM_fnc_cmdOut; };
        _n > 0
    };

    if (_mode == "pend") exitWith {
        if ((_ctx >= 0) && {(diag_tickTime - _ctx) < 2}) then { uiNamespace setVariable ["EEM_cmdPend", [_a, diag_tickTime]]; };
        true
    };

    if (_mode == "tap") exitWith {
        if (((count _pend) == 2) && {(diag_tickTime - (_pend select 1)) < 15}) then { uiNamespace setVariable ["EEM_cmdTapFrame", diag_frameNo]; };
        true
    };

    if (_mode == "rows") exitWith {
        _c = [314261] call EEM_fnc_dockCtrl;
        _n = 40;
        if (!isNull _c) then {
            // width in grid units, less the scroll bar and the text inset (about 5 units)
            _k = ((ctrlPosition _c) select 2) / (pixelW * pixelGrid * 0.5);
            _n = floor ((_k - 5) / (0.52 * 3.96));
        };
        _n max 20
    };

    if (_mode == "wrap") exitWith {
        if (!(_a isEqualType "")) then { _a = str _a; };
        if (!(_b isEqualType 0) || {_b < 10}) then { _b = 40; };
        _rows = [];
        _cur = "";
        {
            _t = _x;
            // A word longer than a row (a URL, a long id) is cut where the row ends.
            while { (count _t) > (_b - 2) } do {
                if (_cur != "") then { _rows pushBack _cur; _cur = ""; };
                _rows pushBack (["", "  "] select ((count _rows) > 0)) + (_t select [0, _b - 2]);
                _t = _t select [_b - 2];
            };
            if (_t != "") then {
                if (_cur == "") then {
                    _cur = (["", "  "] select ((count _rows) > 0)) + _t;
                } else {
                    if (((count _cur) + 1 + (count _t)) > _b) then {
                        _rows pushBack _cur;
                        _cur = "  " + _t;
                    } else {
                        _cur = _cur + " " + _t;
                    };
                };
            };
        } forEach (_a splitString " ");
        if (_cur != "") then { _rows pushBack _cur; };
        _rows
    };

    if (_mode == "paint") exitWith {
        _c = [314261] call EEM_fnc_dockCtrl;
        _n = ["rows"] call EEM_fnc_cmdOut;
        // Refilled only on a new answer, a new width or a new language: a refill would throw the
        // scroll position away. The mark sits on the control, so a dock rebuilt by a preview repaints.
        _t = str [_rev, _n, uiNamespace getVariable ["EEM_lang", ""]];
        if ((!isNull _c) && {!((_c getVariable ["EEM_cmdSig", ""]) isEqualTo _t)}) then {
            _c setVariable ["EEM_cmdSig", _t];
            _rows = [];
            if ((_out select 0) == "") then {
                { _rows pushBack [_x, "footOff", ""]; } forEach (["wrap", (["cmd.empty"] call EEM_fnc_tr), _n] call EEM_fnc_cmdOut);
            } else {
                _rows pushBack [("> " + (_out select 0)), "footOff", ""];
                {
                    _t = _x select 0;
                    _cur = ["note0", "note1", "note2"] select (_x select 1);
                    { _rows pushBack [_x, _cur, _t]; } forEach (["wrap", _t, _n] call EEM_fnc_cmdOut);
                } forEach (_out select 1);
            };
            lbClear _c;
            {
                _c lbAdd (_x select 0);
                _k = (lbSize _c) - 1;
                _c lbSetColor [_k, (["color", (_x select 1)] call EEM_fnc_dockGeom)];
                // The whole answer line on hover, as it was before the wrap.
                if ((_x select 2) != "") then { _c lbSetTooltip [_k, (_x select 2)]; };
            } forEach _rows;
            _c lbSetCurSel -1;
        };
        !isNull _c
    };

    if (_mode == "key") exitWith {
        _n = 0;
        if (!(_a isEqualType []) || {(count _a) < 5}) then {
            diag_log text format ["[EEM] cmdOut: key needs [ctrl, dik, shift, ctrl, alt], got %1", _a];
        } else {
            _k = _a select 1;
            // Enter and the keypad's Enter run the line, as Run does.
            if (_k in [28, 156]) then {
                ["run"] call EEM_fnc_dockAct;
                _n = 1;
            };
            // Up goes back, Down forward; past the newest line the box is empty again. With a
            // modifier held the key is left to the edit box.
            if ((_k in [200, 208]) && {!((_a select 2) isEqualTo true)} && {!((_a select 3) isEqualTo true)} && {!((_a select 4) isEqualTo true)}) then {
                _n = 1;
                if ((count _hist) > 0) then {
                    _at = ((_at + ([-1, 1] select (_k == 208))) max 0) min (count _hist);
                    uiNamespace setVariable ["EEM_cmdHistAt", _at];
                    (_a select 0) ctrlSetText (_hist param [_at, ""]);
                };
            };
        };
        _n == 1
    };

    diag_log text format ["[EEM] cmdOut: unknown mode %1", _mode];
    false
