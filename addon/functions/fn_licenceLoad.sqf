    // onLoad of RscDisplayEEMLicence: the GPL text, one list line per line, scrollable.
    //   [display] call EEM_fnc_licenceLoad  ->  number of lines shown
    // The text is addon/data/license.txt, a copy of LICENSE that tools/gen_dock.cjs keeps in step.
    // A list rather than a text control: it scrolls with the wheel and has a scrollbar.
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) exitWith { diag_log "[EEM] licenceLoad: no display"; 0 };
    private _lb = _d displayCtrl 314275;
    if (isNull _lb) exitWith { diag_log "[EEM] licenceLoad: no list control 314275"; 0 };
    private _txt = loadFile "\eem\data\license.txt";
    lbClear _lb;
    if (_txt == "") exitWith {
        _lb lbAdd (["licence.missing"] call EEM_fnc_tr);
        diag_log "[EEM] licenceLoad: the licence file of the addon is empty or missing";
        1
    };
    // Split by hand: splitString drops empty pieces, and the blank lines are the paragraphs.
    // forEach, not while: onLoad is unscheduled, where a while stops after 10000 rounds.
    private _lines = [];
    private _cur = [];
    {
        if (_x == 10) then { _lines pushBack (toString _cur); _cur = []; } else { if (_x != 13) then { _cur pushBack _x; }; };
    } forEach (toArray _txt);
    if ((count _cur) > 0) then { _lines pushBack (toString _cur); };
    { _lb lbAdd ([_x, " "] select (_x == "")); } forEach _lines;
    diag_log text format ["[EEM] licenceLoad: %1 line(s) of the licence shown", count _lines];
    count _lines
