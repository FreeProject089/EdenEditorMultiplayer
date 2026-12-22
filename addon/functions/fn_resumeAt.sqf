    // Which server gave a resume token. A session id is no proof of the server: any server can list
    // a session under the id of one this game was in, and would be handed the token of that seat.
    //   ["set", token, url] call EEM_fnc_resumeAt  ->  true when noted
    //   ["ok", token] call EEM_fnc_resumeAt        ->  false when the token came from another server
    //                                                  than the one this game talks to
    // In uiNamespace, like the copies of the token itself (preview, terrain change: AGENTS.md 4.26),
    // the last 8. A token nobody noted (an order without an address) passes as before. Never logged.
    params [["_mode", "", [""]], ["_tok", "", [""]], ["_url", "", [""]]];
    private _list = uiNamespace getVariable ["EEM_resumeFrom", []];
    if (!(_list isEqualType [])) then { _list = []; };
    if (_mode == "set") exitWith {
        if ((_tok == "") || {_url == ""}) exitWith { diag_log "[EEM] resumeAt: no token or no address, nothing noted"; false };
        _list = _list select { !((_x select 0) isEqualTo _tok) };
        _list pushBack [_tok, _url];
        if ((count _list) > 8) then { _list deleteRange [0, (count _list) - 8]; };
        uiNamespace setVariable ["EEM_resumeFrom", _list];
        true
    };
    private _at = _list findIf { (_x select 0) isEqualTo _tok };
    if (_at < 0) exitWith { true };
    private _now = uiNamespace getVariable ["EEM_connUrl", ""];
    if (!(_now isEqualType "")) then { _now = ""; };
    [(_list select _at) select 1, _now] call EEM_fnc_srvSame
