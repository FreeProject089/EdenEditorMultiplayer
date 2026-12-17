    // "Save a copy on this PC" (button): the player's own request.
    //   [] call EEM_fnc_localCopySaveNow  ->  action ("save" | "ask" | "skip" | "wait")
    // Saved under the session's name already (and that folder is ours): saved now. Otherwise
    // Save As opens once, prefilled with the session's name, or "<name>_eem" when the loaded
    // mission has that name but is not this session's (never overwritten; the player is told).
    private _tg = call EEM_fnc_localCopyTarget;
    private _n = _tg select 0;
    private _w = _tg select 1;
    if (_n == "") exitWith { diag_log "[EEM] localCopySaveNow: no session, nothing saved"; "skip" };
    private _loadedIsTarget = (missionName != "") && {(toLower missionName) isEqualTo (toLower _n)};
    if (_loadedIsTarget && {!([missionName, worldName] call EEM_fnc_localCopyOwned)}) exitWith {
        private _alt = _n + "_eem";
        diag_log text format ["[EEM] localCopySaveNow: %1.%2 is not this session's mission, Save As offered as %3 instead", _n, _w, _alt];
        [(["msg.localCopyNameTaken", _n, _alt] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        [_alt, _w] call EEM_fnc_localCopyAsk;
        "ask"
    };
    ["ask"] call EEM_fnc_localCopyRun
