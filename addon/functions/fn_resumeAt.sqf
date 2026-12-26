    // Which server gave a resume token. A session id is no proof of the server: any server can list
    // a session under the id of one this game was in, and would be handed the token of that seat.
    //   ["set", token, url] call EEM_fnc_resumeAt  ->  true when noted
    //   ["ok", token] call EEM_fnc_resumeAt        ->  false when the token came from another server
    //                                                  than the one this game talks to
    // One server can have several addresses: the one that gave the token, then each where it proved it
    // knows the seat (fn_seatProof). The last 4 are kept, so going back to the first asks nothing.
    // In uiNamespace, like the copies of the token itself (preview, terrain change: AGENTS.md 4.26),
    // the last 32. A token nobody noted (an order without an address) passes as before. Never logged.
    params [["_mode", "", [""]], ["_tok", "", [""]], ["_url", "", [""]]];
    private _list = uiNamespace getVariable ["EEM_resumeFrom", []];
    if (!(_list isEqualType [])) then { _list = []; };
    if (_mode == "set") exitWith {
        if ((_tok == "") || {_url == ""}) exitWith { diag_log "[EEM] resumeAt: no token or no address, nothing noted"; false };
        private _his = _list select { ((_x select 0) isEqualTo _tok) && {!((_x select 1) isEqualTo _url)} };
        _list = _list select { !((_x select 0) isEqualTo _tok) };
        if ((count _his) > 3) then { _his deleteRange [0, (count _his) - 3]; };
        _list append _his;
        _list pushBack [_tok, _url];
        if ((count _list) > 32) then { _list deleteRange [0, (count _list) - 32]; };
        uiNamespace setVariable ["EEM_resumeFrom", _list];
        true
    };
    _list = _list select { (_x select 0) isEqualTo _tok };
    if ((count _list) == 0) exitWith { true };
    private _now = uiNamespace getVariable ["EEM_connUrl", ""];
    if (!(_now isEqualType "")) then { _now = ""; };
    (_list findIf { [_x select 1, _now] call EEM_fnc_srvSame }) >= 0
