    // Text that came from the network (a member's name, a branch or version label, a note, a server
    // message for a toast), made safe to show. Removed: C0 controls and DEL (a newline in a name
    // breaks the list row), C1 controls U+0080-009F (U+0085 is a line break to some renderers), the
    // bidi controls U+202A-202E and U+2066-2069 (a<U+202E>b shows "b" before "a": a name that reads
    // as somebody else's), the zero-width and direction marks U+200B-200F, U+FEFF and the soft hyphen
    // U+00AD ("Ho<U+200B>st" looks exactly like "Host"). Then cut to a length, "..." marking the cut.
    // The one cleaner for that text: presence, branches, versions, people, toasts (fn_notify,
    // fn_dockNote). Shown only through ctrlSetText / lbAdd / format ARGUMENTS (AGENTS.md 4.11, 4.12).
    //   [text, max] call EEM_fnc_netText        ->  the cleaned text ("" for anything that is not a string)
    //   [text, max, true] call EEM_fnc_netText  ->  the same, line feeds kept (toasts and the command card,
    //                                               whose own texts have several lines)
    // toArray / select do the walking: no while, so no 10000-round cut on a long text (AGENTS.md 4.35).
    params [["_s", ""], ["_n", 200, [0]], ["_lines", false, [false]]];
    if (!(_s isEqualType "")) exitWith { "" };
    if (_n < 4) then { _n = 4; };
    private _a = (toArray _s) select { !(((_x < 32) && {!(_lines && {_x == 10})}) || {_x == 127} || {(_x >= 128) && {_x <= 159}} || {_x == 173} || {(_x >= 8203) && {_x <= 8207}} || {(_x >= 8234) && {_x <= 8238}} || {(_x >= 8294) && {_x <= 8297}} || {_x == 65279}) };
    private _cut = (count _a) > _n;
    if (_cut) then { _a resize (_n - 3); };
    (toString _a) + (["", "..."] select _cut)
