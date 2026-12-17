    // The server refused a write because of one of its limits (docs/dev/protocol.md, limits table):
    // storage-full (the session or the data folder is at its cap) or rate-limited (this connection
    // sends more bytes per second than it allows). Said in plain words, never dropped silently, and
    // at most once per 15 s per code: a refused drag is many ops.
    //   [code, kind] call EEM_fnc_serverLimit  ->  the text shown, "" when it was said less than 15 s
    //                                             ago or the code is not one of these
    // kind is "op.rejected" or "error" (for the log). The edit itself is already recorded as not
    // shared by the caller (fn_unsyncedRemote, from fn_dispatchMsg).
    params [["_code", "", [""]], ["_kind", "", [""]]];
    private _key = ["", "msg.serverStorageFull", "msg.serverRateLimited"] select ((["storage-full", "rate-limited"] find _code) + 1);
    if (_key == "") exitWith { ["warn", "server", "limit code not handled here", ["limit", _code, "kind", _kind]] call EEM_fnc_log; "" };
    private _said = uiNamespace getVariable ["EEM_limitSaidAt", createHashMap];
    private _now = diag_tickTime;
    if ((_now - (_said getOrDefault [_code, -100])) < 15) exitWith { ["info", "server", "limit refusal (already said)", ["limit", _code, "kind", _kind]] call EEM_fnc_log; "" };
    _said set [_code, _now];
    uiNamespace setVariable ["EEM_limitSaidAt", _said];
    private _txt = [_key] call EEM_fnc_tr;
    ["warn", "server", "limit refusal", ["limit", _code, "kind", _kind]] call EEM_fnc_log;
    if (is3DEN) then { [_txt, 2] call EEM_fnc_menuSay; } else { systemChat _txt; };
    _txt
