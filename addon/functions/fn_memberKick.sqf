    // Asks the server to remove a member from the session (lobby.kick; the server checks the rights).
    //   [clientId] call EEM_fnc_memberKick  ->  true when sent
    // The dock asks for a confirmation first (fn_dockAct kickSel -> kickGo).
    if ((count _this) < 1) exitWith { diag_log "[EEM] memberKick: needs [clientId]"; false };
    private _cid = _this select 0;
    if (!(_cid isEqualType "") || {_cid == ""}) exitWith { diag_log "[EEM] memberKick: no clientId"; false };
    if (_cid isEqualTo (missionNamespace getVariable ["EEM_clientId", ""])) exitWith { diag_log "[EEM] memberKick: refused, that is this client"; false };
    if ((call EEM_fnc_actSid) == "") exitWith { diag_log "[EEM] memberKick: not in a session"; false };
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    // actSend stamps clientId with this client's id; lobby.kick reads it as the target, so it is overridden here.
    ["lobby.kick", createHashMapFromArray [["clientId", _cid]]] call EEM_fnc_actSend;
    diag_log text format ["[EEM] memberKick: %1 sent", _cid];
    true
