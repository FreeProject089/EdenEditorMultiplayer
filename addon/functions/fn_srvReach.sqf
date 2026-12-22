    // Puts the game on a server: the one it is on when there is one, else the first of
    // fn_srvCandidates that answers.
    //   [fresh] call EEM_fnc_srvReach  ->  [url, ""] | ["", "every address tried"]
    // SCHEDULED only (fn_dockReach). fresh = true reconnects even when a socket is up: the person
    // just picked another server. The address that answered is kept, so the next connect, the
    // invite and the server card all name the same one.
    params [["_fresh", false, [false]]];
    if (!canSuspend) exitWith { diag_log "[EEM] srvReach: called unscheduled, nothing tried"; ["", "unscheduled"] };
    private _cur = missionNamespace getVariable ["EEM_menuUrl", ""];
    if ((!_fresh) && {[] call EEM_fnc_srvUp}) exitWith { [_cur, ""] };
    private _primary = [] call EEM_fnc_serverUrl;
    private _list = [] call EEM_fnc_srvCandidates;
    private _url = "";
    diag_log text format ["[EEM] srvReach: candidates %1 (address in effect %2)", _list, _primary];
    {
        if (_url == "") then {
            uiNamespace setVariable ["EEM_dockFlow", (["dock.host.connecting", _x] call EEM_fnc_tr)];
            if (([_x, 6] call EEM_fnc_dockReach) select 0) then { _url = _x; };
        };
    } forEach _list;
    if (_url == "") exitWith {
        missionNamespace setVariable ["EEM_menuUrl", _primary];
        diag_log text format ["[EEM] srvReach: failed, tried %1", _list];
        ["", _list joinString ", "]
    };
    if (!(_url isEqualTo _primary)) then {
        profileNamespace setVariable ["EEM_serverUrl", _url];
        saveProfileNamespace;
        diag_log text format ["[EEM] srvReach: %1 answered instead of %2, saved as the server address", _url, _primary];
    };
    [_url, ""]
