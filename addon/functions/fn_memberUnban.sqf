    // Lets a member who was kicked back into the session before the 24 hours are over (lobby.unban;
    // the server checks the rights: host or admin).
    //   [clientId] call EEM_fnc_memberUnban  ->  true when sent
    // The dock asks for a confirmation first (fn_dockAct unbanSel -> unbanGo).
    if ((count _this) < 1) exitWith { diag_log "[EEM] memberUnban: needs [clientId]"; false };
    private _cid = _this select 0;
    if (!(_cid isEqualType "") || {_cid == ""}) exitWith { diag_log "[EEM] memberUnban: no clientId"; false };
    if ((call EEM_fnc_actSid) == "") exitWith { diag_log "[EEM] memberUnban: not in a session"; false };
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    // As in fn_memberKick: the target's clientId overrides the one actSend stamps.
    ["lobby.unban", createHashMapFromArray [["clientId", _cid]]] call EEM_fnc_actSend;
    diag_log text format ["[EEM] memberUnban: %1 sent", _cid];
    true
