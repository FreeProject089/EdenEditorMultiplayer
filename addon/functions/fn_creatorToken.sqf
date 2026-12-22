    // The creator token of the sessions this PC created (session.created `creatorToken`, 0.7.0): with
    // it the server lists the creator's own private session to them (params.creatorToken on ui.query
    // "sessions" and session.list). Kept per server and session, in uiNamespace (survives a preview)
    // and in the profile (a restart, 20 entries at most, oldest dropped). The value is never logged.
    //   ["set", sessionId, token] call EEM_fnc_creatorToken  ->  true when kept
    //   ["get"] call EEM_fnc_creatorToken                    ->  the newest token for the server this
    //                                                            game talks to, "" when none
    //   ["for", sessionId] call EEM_fnc_creatorToken         ->  the token of that session on this
    //                                                            server, "" when none (fn_joinMsg: an
    //                                                            imported public session waits for the
    //                                                            joiner that holds it, who becomes host)
    params [["_mode", "get", [""]], ["_sid", "", [""]], ["_tok", "", [""]]];
    private _url = uiNamespace getVariable ["EEM_connUrl", ""];
    if (!(_url isEqualType "")) then { _url = ""; };
    _url = toLower _url;
    private _list = uiNamespace getVariable ["EEM_creatorTokens", nil];
    if (isNil "_list") then { _list = profileNamespace getVariable ["EEM_creatorTokens", []]; };
    if (!(_list isEqualType [])) then { _list = []; };
    _list = _list select { (_x isEqualType []) && {(count _x) == 3} && {({_x isEqualType ""} count _x) == 3} };
    if (_mode == "set") exitWith {
        private _ok = (_sid != "") && {(count _tok) >= 16} && {(count _tok) <= 128} && {({!((_x >= 48 && {_x <= 57}) || {(_x >= 65 && {_x <= 90})} || {(_x >= 97 && {_x <= 122})} || {_x in [45, 95]})} count (toArray _tok)) == 0};
        if (!_ok) exitWith { diag_log "[EEM] creatorToken: session.created without a usable creator token, none kept"; false };
        _list = _list select { !(((_x select 0) isEqualTo _url) && {(_x select 1) isEqualTo _sid}) };
        _list pushBack [_url, _sid, _tok];
        if ((count _list) > 20) then { _list deleteRange [0, (count _list) - 20]; };
        uiNamespace setVariable ["EEM_creatorTokens", _list];
        profileNamespace setVariable ["EEM_creatorTokens", _list];
        saveProfileNamespace;
        diag_log text format ["[EEM] creatorToken: kept for %1 (%2 known)", _sid, count _list];
        true
    };
    private _out = "";
    if (_mode == "for") exitWith {
        if (_sid == "") exitWith { "" };
        { if (((_x select 0) isEqualTo _url) && {(_x select 1) isEqualTo _sid}) then { _out = _x select 2; }; } forEach _list;
        // Not kept here: the app's launch order for this very session may carry it (fn_intentParse).
        // It goes to the server the order names; an order without an address matches by session id.
        private _io = uiNamespace getVariable ["EEM_intent", createHashMap];
        if ((_out == "") && {_io isEqualType createHashMap} && {(_io getOrDefault ["sessionId", ""]) isEqualTo _sid}) then {
            private _it = _io getOrDefault ["creatorToken", ""];
            private _iu = _io getOrDefault ["tokenUrl", ""];
            if (!(_iu isEqualType "")) then { _iu = ""; };
            if ((_it isEqualType "") && {(_iu == "") || {[_iu, _url] call EEM_fnc_srvSame}}) then { _out = _it; };
        };
        _out
    };
    { if ((_x select 0) isEqualTo _url) then { _out = _x select 2; }; } forEach _list;
    _out
