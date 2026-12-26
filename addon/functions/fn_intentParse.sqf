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
    _u = [_u] call EEM_fnc_urlNormal;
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
    // The launcher trades the password for a one-shot server ticket so the order file never
    // holds the password. The ticket then travels in the password field and wins over it.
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
    // A saved mission to open (launcher /api/play with a mission id): folder "Name.World" and its
    // profile folder, both as Arma names them on disk (URL-encoded). The terrain follows the folder.
    private _ms = _j getOrDefault ["mission", ""];
    if (!(_ms isEqualType "")) then { _ms = ""; };
    _ms = [_ms, 128, _alnum + "_-.%"] call EEM_fnc_intentClean;
    if ((_ms != "") && {(_ms find ".") > 0}) then {
        _out set ["mission", _ms];
        private _msW = (_ms splitString ".") select ((count (_ms splitString ".")) - 1);
        if ((_w == "") && {([_msW, 40, _alnum + "_"] call EEM_fnc_intentClean) != ""}) then { _w = _msW; _out set ["world", _w]; };
    };
    private _mpf = _j getOrDefault ["missionProfile", ""];
    if (!(_mpf isEqualType "")) then { _mpf = ""; };
    _mpf = [_mpf, 64, _alnum + "_-.%"] call EEM_fnc_intentClean;
    if (((_out getOrDefault ["mission", ""]) isEqualTo "") isEqualTo false) then { _out set ["missionProfile", _mpf]; };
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
    // Host settings the app's Host form chooses (additive, the admin API's names): script sharing,
    // the session's required mods and whether they are enforced. Carried into session.create by
    // fn_intentRequest so the app's later admin call changes nothing. Absent = the server's default.
    private _hai = _j getOrDefault ["allowInit", nil];
    if (!isNil "_hai") then { if (_hai isEqualType true) then { _out set ["allowInit", _hai]; }; };
    private _hen = _j getOrDefault ["enforceMods", nil];
    if (!isNil "_hen") then { if (_hen isEqualType true) then { _out set ["enforceMods", _hen]; }; };
    private _hrm = _j getOrDefault ["requiredMods", []];
    private _hmods = [];
    if (_hrm isEqualType []) then {
        {
            if ((_x isEqualType createHashMap) && {(count _hmods) < 128}) then {
                private _hn = _x getOrDefault ["name", ""];
                private _hw = _x getOrDefault ["workshopId", ""];
                if (!(_hn isEqualType "")) then { _hn = ""; };
                if (!(_hw isEqualType "")) then { _hw = ""; };
                _hn = [_hn, 64, _alnum + "_-.@ ()&'+"] call EEM_fnc_intentClean;
                _hw = [_hw, 20, "0123456789"] call EEM_fnc_intentClean;
                if (_hn != "") then { _hmods pushBack createHashMapFromArray [["name", _hn], ["workshopId", _hw]]; };
            };
        } forEach _hrm;
    };
    if ((count _hmods) > 0) then { _out set ["requiredMods", _hmods]; };
    // A host seat the app reserved when it imported this session (app-native intent.rs, names agreed
    // with the app): `creatorToken` (a public import waits for the joiner holding it) and `seat`
    // {clientId, resumeToken} (the game joins as that client, with that token). Join orders for a
    // named session only. Credentials: refused whole on one bad character, never cleaned (a cleaned
    // token is a wrong token), never logged. fn_intentSeat puts them to use.
    private _tokOk = { (_this isEqualType "") && {(count _this) >= 16} && {(count _this) <= 128} && {({!((_x >= 48 && {_x <= 57}) || {(_x >= 65 && {_x <= 90})} || {(_x >= 97 && {_x <= 122})} || {_x in [45, 95]})} count (toArray _this)) == 0} };
    private _ctk = _j getOrDefault ["creatorToken", ""];
    private _seat = _j getOrDefault ["seat", createHashMap];
    private _seatIn = (_seat isEqualType createHashMap) && {(count _seat) > 0};
    private _seatCid = "";
    private _seatTok = "";
    if (_seatIn) then {
        _seatCid = _seat getOrDefault ["clientId", ""];
        _seatTok = _seat getOrDefault ["resumeToken", ""];
        if (!(_seatCid isEqualType "")) then { _seatCid = ""; };
        if (!(_seatTok isEqualType "")) then { _seatTok = ""; };
    };
    private _seatCidOk = ((count _seatCid) >= 1) && {(count _seatCid) <= 64} && {!((_seatCid select [0, 4]) isEqualTo "imp_")} && {({!((_x >= 48 && {_x <= 57}) || {(_x >= 65 && {_x <= 90})} || {(_x >= 97 && {_x <= 122})} || {_x in [45, 95]})} count (toArray _seatCid)) == 0};
    private _forJoin = (_role == "join") && {_sid != ""};
    if (_forJoin && {_ctk call _tokOk}) then { _out set ["creatorToken", _ctk]; };
    if (_forJoin && {_seatCidOk} && {_seatTok call _tokOk}) then { _out set ["seat", createHashMapFromArray [["clientId", _seatCid], ["resumeToken", _seatTok]]]; };
    // Their server, kept apart: a failed order empties serverUrl, and these must not go elsewhere then.
    if ((("creatorToken" in _out) || {"seat" in _out}) && {"serverUrl" in _out}) then { _out set ["tokenUrl", _out get "serverUrl"]; };
    if ((!(_ctk isEqualTo "")) && {!("creatorToken" in _out)}) then { diag_log "[EEM] intent: creatorToken refused (join order for a named session only, 16 to 128 of A-Z a-z 0-9 _ -)"; };
    if (_seatIn && {!("seat" in _out)}) then { diag_log "[EEM] intent: seat refused (join order for a named session only, a client id of 1 to 64 of A-Z a-z 0-9 _ - not imp_, a token of 16 to 128)"; };
    private _lg = _j getOrDefault ["lang", ""]; if (!(_lg isEqualType "")) then { _lg = ""; }; if ((_lg != "") && {!(_lg in (([] call EEM_fnc_langList) apply { _x select 0 }))}) then { diag_log text format ["[EEM] intent: unknown lang %1 ignored (follow the game)", _lg]; _lg = ""; }; _out set ["lang", _lg];
    diag_log text format ["[EEM] intent: role=%1 server=%2 session=%3 code=%4 world=%5 autoEden=%6 password=%7 mission=%8 creatorToken=%9", _role, _out getOrDefault ["serverUrl", "(none)"], _sid, _code != "", _w, _out getOrDefault ["autoEden", false], (count _pw) > 0, _out getOrDefault ["mission", ""], "creatorToken" in _out];
    diag_log text format ["[EEM] intent: reserved seat=%1", "seat" in _out];
    // A list invite the app's join flow carries (app-native core/intent.rs `invite`, eeml_ + 64
    // hex): a join order only, with a session or a code to go with it. fn_intentRequest hands it to
    // the join frame (fn_allow "pend"). Never logged, only whether it came.
    private _inv = _j getOrDefault ["invite", ""];
    if (!(_inv isEqualType "")) then { _inv = ""; };
    if ((_role == "join") && {(_sid != "") || {_code != ""}} && {["shape", _inv] call EEM_fnc_allow}) then { _out set ["invite", _inv]; };
    if ((_inv != "") && {!("invite" in _out)}) then { diag_log "[EEM] intent: invite refused (a join order with a session or a code, eeml_ and 64 lowercase hex)"; };
    diag_log text format ["[EEM] intent: invite=%1", "invite" in _out];
    _out
