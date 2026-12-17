    // Asks the server to give a session member another role (lobby.role; the server checks the rights).
    //   [clientId, role] call EEM_fnc_memberRole  ->  true when sent
    if ((count _this) < 2) exitWith { diag_log "[EEM] memberRole: needs [clientId, role]"; false };
    private _cid = _this select 0;
    private _role = _this select 1;
    if (!(_cid isEqualType "") || {_cid == ""}) exitWith { diag_log "[EEM] memberRole: no clientId"; false };
    if (!(_role in ["editor", "viewer"])) exitWith { diag_log text format ["[EEM] memberRole: role %1 refused (editor or viewer)", _role]; false };
    if ((call EEM_fnc_actSid) == "") exitWith { diag_log "[EEM] memberRole: not in a session"; false };
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    // actSend stamps clientId with this client's id; lobby.role reads it as the target, so it is overridden here.
    ["lobby.role", createHashMapFromArray [["clientId", _cid], ["role", _role]]] call EEM_fnc_actSend;
    diag_log text format ["[EEM] memberRole: %1 -> %2 sent", _cid, _role];
    true
