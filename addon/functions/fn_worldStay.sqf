    // D1: "Stay here, work locally": join the refused session again, DETACHED.
    //
    //   [] call EEM_fnc_worldStay  ->  true when the request was sent
    //
    // Uses the credentials of the refused join (EEM_worldRefusal, kept in memory only until it is
    // used or the session is left). The server decides: it accepts the flag only for an existing
    // session, sends us no state and no ops, and refuses our ops (op.rejected "detached").
    private _r = missionNamespace getVariable ["EEM_worldRefusal", createHashMap];
    if (!(_r isEqualType createHashMap)) exitWith { diag_log "[EEM] worldStay: no refused join to answer"; false };
    if ((count _r) == 0) exitWith { diag_log "[EEM] worldStay: no refused join to answer"; false };
    private _sid = _r getOrDefault ["sid", ""];
    private _code = _r getOrDefault ["code", ""];
    private _pass = _r getOrDefault ["password", ""];
    private _m = [_sid, _code, _pass, 0] call EEM_fnc_joinMsg;
    _m set ["detached", true];
    _m set ["reqId", (call EEM_fnc_actReqId)];
    [_m, _sid] call EEM_fnc_identityAttach;
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] worldStay: asked to join %1 detached (this Eden is on %2)", _sid, worldName];
    true
