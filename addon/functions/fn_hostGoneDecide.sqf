    // Host gone (0.6.0, no handoff): tell this member and keep the mission, or not. Pure (AT137).
    //   [event, embedded, isHost, joined, lostForSec, told, reason] call EEM_fnc_hostGoneDecide  ->  [bool, why]
    // event: "closed" (session.closed from the server) | "socketLost" (no socket for lostForSec s).
    // embedded: the session's server runs inside the host's game (session.state serverEmbedded).
    // told: this member was already told for this session. reason: session.closed reason.
    // A dedicated or LAN server that stops for a restart ("server-stopping", not embedded) keeps
    // the session: nothing to tell. A lost socket counts only on an embedded server, after 20 s.
    if ((count _this) < 7) exitWith { diag_log "[EEM] hostGoneDecide: 7 arguments expected"; [false, "bad-args"] };
    private _ev = _this select 0;
    private _emb = (_this select 1) isEqualTo true;
    private _isHost = (_this select 2) isEqualTo true;
    private _joined = (_this select 3) isEqualTo true;
    private _lost = _this select 4;
    private _told = (_this select 5) isEqualTo true;
    private _reason = _this select 6;
    if (!(_lost isEqualType 0)) then { _lost = 0; };
    if (!(_reason isEqualType "")) then { _reason = ""; };
    if (_told) exitWith { [false, "already-told"] };
    if (!_joined) exitWith { [false, "no-session"] };
    if (_isHost) exitWith { [false, "host"] };
    if ((_ev isEqualTo "closed") && {_reason == "server-stopping"} && {!_emb}) exitWith { [false, "server-restart"] };
    if (_ev isEqualTo "closed") exitWith { [true, "closed"] };
    if (!(_ev isEqualTo "socketLost")) exitWith { [false, "unknown-event"] };
    if (!_emb) exitWith { [false, "not-embedded"] };
    if (_lost < 20) exitWith { [false, "wait"] };
    [true, "lost-20s"]
