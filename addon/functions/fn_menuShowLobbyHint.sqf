    // Report the selected lobby, so the list is visibly live.
    //
    // The list had an EMPTY LBSelChanged handler. A control that reacts to a
    // click and then does nothing reads as a broken dialog - it is one of the
    // "things that look like buttons" in the screenshots. Selecting a row now
    // says which lobby it is and whether it can be joined directly, and it arms
    // or disarms the Join button to match.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] menuShowLobbyHint: dialog not found" };
    private _lb = _d displayCtrl 32;
    if (isNull _lb) exitWith { diag_log "[EEM] menuShowLobbyHint: no lobby list" };
    private _i = lbCurSel _lb;
    private _hint = _d displayCtrl 33;
    private _join = _d displayCtrl 79;
    if (_i < 0) then {
        if (!isNull _hint) then { _hint ctrlSetText (["join.empty"] call EEM_fnc_tr); };
        if (!isNull _join) then { _join ctrlEnable false; };
        return;
    };
    if (!isNull _join) then { _join ctrlEnable true; };
    private _l = (missionNamespace getVariable ["EEM_lobbies", []]) select _i;
    if (isNil "_l") exitWith {};
    if (!isNull _hint) then {
        _hint ctrlSetText format [
            "%1 - %2%3",
            _l getOrDefault ["title", "?"],
            _l getOrDefault ["players", 0],
            if ((_l getOrDefault ["private", false]) || {_l getOrDefault ["hasPassword", false]}) then { "  (code)" } else { "" }
        ];
    };
    diag_log text format ["[EEM] menuShowLobbyHint: row %1 selected", _i];
