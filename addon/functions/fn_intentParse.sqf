    // Parses and whitelists the launcher's intent JSON; an invalid field is dropped, the rest kept.
    //   [rawJson] call EEM_fnc_intentParse  ->  HashMap (empty when refused)
    params [["_raw", "", [""]]];
    if ((_raw select [0, 1]) != "{") exitWith {
        diag_log text format ["[EEM] intent: ignored, not a JSON object (%1)", _raw select [0, 40]];
        createHashMap
    };
    private _j = [_raw] call EEM_fnc_jsonParse;
    if (isNil "_j") exitWith {
        diag_log "[EEM] intent: ignored, the JSON did not parse";
        createHashMap
    };
    if (!(_j isEqualType createHashMap)) exitWith {
        diag_log "[EEM] intent: ignored, not an object";
        createHashMap
    };
    private _alnum = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    private _out = createHashMap;
    private _u = _j getOrDefault ["serverUrl", ""];
    if (!(_u isEqualType "")) then { _u = ""; };
    if ([_u] call EEM_fnc_urlValid) then { _out set ["serverUrl", _u]; };
    private _sid = _j getOrDefault ["sessionId", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    _sid = [_sid, 64, _alnum + "_-"] call EEM_fnc_intentClean;
    if (_sid != "") then { _out set ["sessionId", _sid]; };
    private _code = _j getOrDefault ["code", ""];
    if (!(_code isEqualType "")) then { _code = ""; };
    _code = [_code, 32, _alnum] call EEM_fnc_intentClean;
    if (_code != "") then { _out set ["code", _code]; };
    private _pw = _j getOrDefault ["password", ""];
    if (!(_pw isEqualType "")) then { _pw = ""; };
    if ((count _pw) <= 128) then { _out set ["password", _pw]; };
    private _tk = _j getOrDefault ["ticket", ""];
    if (!(_tk isEqualType "")) then { _tk = ""; };
    if (((count _tk) > 0) && {(count _tk) <= 64}) then { _out set ["password", _tk]; _pw = _tk; };
    private _nm = _j getOrDefault ["name", ""];
    if (!(_nm isEqualType "")) then { _nm = ""; };
    if (((count _nm) > 0) && {(count _nm) <= 48}) then { _out set ["name", _nm]; };
    private _col = _j getOrDefault ["color", ""];
    if (!(_col isEqualType "")) then { _col = ""; };
    if ([_col] call EEM_fnc_colorIsHex) then { _out set ["color", _col]; };
    private _w = _j getOrDefault ["world", ""];
    if (!(_w isEqualType "")) then { _w = ""; };
    _w = [_w, 40, _alnum + "_"] call EEM_fnc_intentClean;
    if (_w != "") then { _out set ["world", _w]; };
    private _role = _j getOrDefault ["role", ""];
    if (!(_role in ["host", "join", "solo", "server"])) then { _role = ""; };
    if ((_role == "") && {(_sid != "") || {_code != ""}}) then { _role = "join"; };
    if (_role == "") then { _role = "host"; };
    _out set ["role", _role];
    // Off unless the launcher explicitly asks: the launcher writes false by default.
    private _ae = _j getOrDefault ["autoEden", false];
    _out set ["autoEden", (_ae isEqualTo true)];
    private _ti = _j getOrDefault ["title", ""];
    if (!(_ti isEqualType "")) then { _ti = ""; };
    if ((count _ti) <= 48) then { _out set ["title", _ti]; };
    private _vi = _j getOrDefault ["visibility", "public"];
    if (!(_vi in ["public", "private"])) then { _vi = "public"; };
    _out set ["visibility", _vi];
    private _mp = _j getOrDefault ["maxPlayers", 8];
    if (!(_mp isEqualType 0)) then { _mp = 8; };
    _out set ["maxPlayers", _mp];
    private _lg = _j getOrDefault ["lang", ""]; if (!(_lg isEqualType "")) then { _lg = ""; }; if ((_lg != "") && {!(_lg in (([] call EEM_fnc_langList) apply { _x select 0 }))}) then { diag_log text format ["[EEM] intent: unknown lang %1 ignored (follow the game)", _lg]; _lg = ""; }; _out set ["lang", _lg];
    diag_log text format ["[EEM] intent: role=%1 server=%2 session=%3 code=%4 world=%5 autoEden=%6 password=%7", _role, _out getOrDefault ["serverUrl", "(none)"], _sid, _code != "", _w, _out getOrDefault ["autoEden", false], (count _pw) > 0];
    _out
