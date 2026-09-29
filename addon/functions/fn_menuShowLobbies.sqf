    params ["_lobbies"];
    if (!(_lobbies isEqualType [])) exitWith {
        diag_log text format ["[EEM] menuShowLobbies: expected array, got %1", typeName _lobbies];
    };

    // Keep the list for the double-click handler, and a parallel array of
    // sessionIds: RscListBox rows are strings, so the id has to be remembered
    // out of band or the row text would have to carry it.
    missionNamespace setVariable ["EEM_lobbyRows", _lobbies];

    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log text format ["[EEM] menuShowLobbies: %1 lobby/lobbies cached (dialog closed)", count _lobbies];
    };

    private _list = _d displayCtrl 32;
    private _empty = _d displayCtrl 33;
    private _n = count _lobbies;

    if (_n == 0) exitWith {
        if (!isNull _list) then { lbClear _list; };
        if (!isNull _empty) then {
            _empty ctrlSetText "No public lobby. Host one, or join with a code.";
        };
        diag_log "[EEM] lobby list: empty";
    };

    lbClear _list;
    {
        private _l = _x;
        if !(_l isEqualType []) exitWith {};
        private _title = _l select 0;
        private _host = _l select 1;
        private _players = _l select 2;
        private _max = _l select 3;
        private _hasPass = _l select 4;
        private _ver = _l select 5;
        if (!(_title isEqualType "")) then { _title = "untitled" };
        if (_title == "") then { _title = "untitled" };
        // No double quotes: the listbox is plain text, but a quote here would
        // confuse anyone reading the row back out of a bug report.
        _list lbAdd format ["%1  -  %2  (%3/%4)%5%6",
            _title, _host, _players, _max,
            if (_hasPass) then { "  [lock]" } else { "" },
            if (_ver != "") then { format ["  EEM %1", _ver] } else { "" }];
    } forEach _lobbies;

    if (!isNull _empty) then { _empty ctrlSetText ""; };
    diag_log text format ["[EEM] lobby list: %1 row(s) shown", _n];
