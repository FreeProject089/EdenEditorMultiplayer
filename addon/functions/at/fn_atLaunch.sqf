    // Autotest cases AT112-AT116 and AT370-AT374: launch intent watchdog, main-menu screen, credits, server address (AGENTS.md §4.27).
    // A separate function with locals declared up front, so a refused form only loses these cases
    // (§4.15). Nothing is sent to a server and no intent is left behind.
    private _pend = false;
    private _r = false;
    private _r2 = false;
    _pend = (uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true;

    // With a real launch intent pending, AT112 and AT113 would act on it, so they SKIP instead.
    // AT112 - with no intent pending, the request is not sent twice.
    if (_pend) then {
        ["AT112.intentRequestIdle", false, "an intent is pending", "a launch intent is pending in this run"] call EEM_fnc_atCheck;
    } else {
        _r = ["autotest"] call EEM_fnc_intentRequest;
        ["AT112.intentRequestIdle", (_r isEqualTo false), format ["returned=%1", _r]] call EEM_fnc_atCheck;
    };

    // AT113 - the frame watchdog does nothing when no intent is pending.
    if (_pend) then {
        ["AT113.launchWatchIdle", false, "an intent is pending", "a launch intent is pending in this run"] call EEM_fnc_atCheck;
    } else {
        _r = [] call EEM_fnc_launchWatch;
        _r2 = (uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo false;
        ["AT113.launchWatchIdle", (_r isEqualTo false) && _r2, format ["returned=%1 stillIdle=%2", _r, _r2]] call EEM_fnc_atCheck;
    };

    // AT114 - the main-menu screen refuses to launch without a valid terrain, and leaves no intent.
    _r = ["solo", "", "", "", "", ""] call EEM_fnc_mainIntent;
    _r2 = ["solo", "EEM_noSuchWorld", "", "", "", ""] call EEM_fnc_mainIntent;
    ["AT114a.mainIntentNoWorld", (_r isEqualTo false), format ["returned=%1", _r]] call EEM_fnc_atCheck;
    ["AT114b.mainIntentMissingWorld", (_r2 isEqualTo false) && {((uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo _pend)}, format ["returned=%1", _r2]] call EEM_fnc_atCheck;

    // AT115 - a server address is cleaned of an old launcher's route (wss://<tunnel>/v1/health on
    // 2026-12-14: 30 failed connects); a reverse-proxy path is kept. The rows after the first line
    // are the app's own (app-native/src/core/url.rs, one_server_however_its_address_is_written).
    private _n115 = [["wss://a.trycloudflare.com/v1/health", "wss://a.trycloudflare.com"], ["ws://127.0.0.1:8090/", "ws://127.0.0.1:8090"], ["  ws://10.0.0.2:8090/health ", "ws://10.0.0.2:8090"], ["wss://h.example/eem", "wss://h.example/eem"], ["ws://127.0.0.1:8091", "ws://127.0.0.1:8091"],
        ["wss://eem.example.org", "wss://eem.example.org"], [" wss://eem.example.org ", "wss://eem.example.org"], ["wss://eem.example.org/", "wss://eem.example.org"], [" https://eem.example.org/v1/health/ ", "wss://eem.example.org"], ["HTTPS://EEM.example.org/V1/Info", "wss://eem.example.org"], ["wss://eem.example.org:443/admin", "wss://eem.example.org"], ["https://eem.example.org/admin/#sessions/x", "wss://eem.example.org"],
        ["http://192.0.2.7:8090/v1/sessions?all=1", "ws://192.0.2.7:8090"], ["192.0.2.7:8090", "ws://192.0.2.7:8090"], ["https://x.org/eem/v1/health", "wss://x.org/eem"], ["localhost:8090", "ws://127.0.0.1:8090"], ["ftp://x", "ftp://x"], ["word", "word"], ["", ""]];
    private _bad115 = [];
    { if (!(([_x select 0] call EEM_fnc_urlNormal) isEqualTo (_x select 1))) then { _bad115 pushBack [_x select 0, [_x select 0] call EEM_fnc_urlNormal]; }; } forEach _n115;
    ["AT115.urlNormal", (count _bad115) == 0, format ["%1 case(s), wrong: %2", count _n115, _bad115]] call EEM_fnc_atCheck;

    // AT116 - who picks the server: a launch intent only while it is being carried out, then the
    // server it reached, and the person's own address over both. On 2026-12-14 a failed intent on
    // 8091 kept winning over the 8090 the person chose. State is restored in the same block.
    private _r116 = [];
    isNil {
        private _svI = uiNamespace getVariable ["EEM_intent", createHashMap];
        private _svP = uiNamespace getVariable ["EEM_intentPending", false];
        private _svL = uiNamespace getVariable ["EEM_intentUrlLive", ""];
        private _svU = profileNamespace getVariable ["EEM_serverUrl", ""];
        profileNamespace setVariable ["EEM_serverUrl", "ws://127.0.0.1:8090"];
        uiNamespace setVariable ["EEM_intentUrlLive", ""];
        uiNamespace setVariable ["EEM_intent", createHashMapFromArray [["serverUrl", "ws://127.0.0.1:8091"]]];
        uiNamespace setVariable ["EEM_intentPending", true];
        _r116 pushBack ([] call EEM_fnc_serverUrl);
        uiNamespace setVariable ["EEM_intentPending", false];
        _r116 pushBack ([] call EEM_fnc_serverUrl);
        uiNamespace setVariable ["EEM_intentUrlLive", "ws://10.0.0.9:8090"];
        _r116 pushBack ([] call EEM_fnc_serverUrl);
        uiNamespace setVariable ["EEM_intent", _svI];
        uiNamespace setVariable ["EEM_intentPending", _svP];
        uiNamespace setVariable ["EEM_intentUrlLive", _svL];
        profileNamespace setVariable ["EEM_serverUrl", _svU];
    };
    ["AT116.serverUrlPriority", _r116 isEqualTo ["ws://127.0.0.1:8091", "ws://127.0.0.1:8090", "ws://10.0.0.9:8090"], format ["pending intent -> %1, finished intent -> %2, reached server -> %3", _r116 select 0, _r116 select 1, _r116 select 2]] call EEM_fnc_atCheck;


    // AT370-AT374: the launch order's reserved seat and creator token (0.7.0, fn_intentParse,
    // fn_intentSeat, fn_creatorToken). Values are made up and never logged; EEM_intent,
    // EEM_instanceId and EEM_creatorTokens are put back. Nothing joins and nothing is sent.
    private _svIn = [uiNamespace getVariable "EEM_intent"];
    private _svId = [uiNamespace getVariable "EEM_instanceId"];
    private _svCt = [uiNamespace getVariable "EEM_creatorTokens"];
    private _tk = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    private _ip = createHashMap;

    // AT370 - a join order keeps a well-formed seat and token.
    _ip = [format ["{""role"":""join"",""sessionId"":""sess_at370"",""creatorToken"":""%1"",""seat"":{""clientId"":""ent_0123456789abcdef"",""resumeToken"":""%1""}}", _tk]] call EEM_fnc_intentParse;
    private _seat = _ip getOrDefault ["seat", createHashMap];
    ["AT370.intentSeatKept", ((_ip getOrDefault ["creatorToken", ""]) isEqualTo _tk) && {_seat isEqualType createHashMap} && {(_seat getOrDefault ["clientId", ""]) isEqualTo "ent_0123456789abcdef"} && {(_seat getOrDefault ["resumeToken", ""]) isEqualTo _tk}, format ["token kept %1, seat id %2, seat token kept %3", (_ip getOrDefault ["creatorToken", ""]) isEqualTo _tk, _seat getOrDefault ["clientId", ""], (_seat getOrDefault ["resumeToken", ""]) isEqualTo _tk]] call EEM_fnc_atCheck;

    // AT371 - refused whole: a short token, a token with a quote, an imp_ seat id, a seat on a
    // solo order. Nothing half-kept.
    private _b1 = ["{""role"":""join"",""sessionId"":""sess_at371"",""creatorToken"":""short""}"] call EEM_fnc_intentParse;
    // A quote inside the token, escaped for JSON (backslash, quote: built from codes, see AGENTS 4.3).
    private _bq = toString [92, 34];
    private _b2 = [format ["{""role"":""join"",""sessionId"":""sess_at371"",""creatorToken"":""%1x%2y""}", _tk select [0, 20], _bq]] call EEM_fnc_intentParse;
    private _b3 = [format ["{""role"":""join"",""sessionId"":""sess_at371"",""seat"":{""clientId"":""imp_x"",""resumeToken"":""%1""}}", _tk]] call EEM_fnc_intentParse;
    private _b4 = [format ["{""role"":""solo"",""mission"":""x.Altis"",""seat"":{""clientId"":""ent_1"",""resumeToken"":""%1""},""creatorToken"":""%1""}", _tk]] call EEM_fnc_intentParse;
    ["AT371.intentSeatRefused", !("creatorToken" in _b1) && {!("creatorToken" in _b2)} && {!("seat" in _b3)} && {!("seat" in _b4)} && {!("creatorToken" in _b4)}, format ["short %1, quote %2, imp_ seat %3, solo seat %4 token %5", "creatorToken" in _b1, "creatorToken" in _b2, "seat" in _b3, "seat" in _b4, "creatorToken" in _b4]] call EEM_fnc_atCheck;

    // AT372 - the order's token is the one a join of that very session sends, and only that one.
    uiNamespace setVariable ["EEM_creatorTokens", []];
    uiNamespace setVariable ["EEM_intent", createHashMapFromArray [["role", "join"], ["sessionId", "sess_at372"], ["creatorToken", _tk]]];
    private _f1 = ["for", "sess_at372"] call EEM_fnc_creatorToken;
    private _f2 = ["for", "sess_at372b"] call EEM_fnc_creatorToken;
    ["AT372.creatorTokenFromIntent", (_f1 isEqualTo _tk) && {_f2 isEqualTo ""}, format ["same session %1, other session empty %2", _f1 isEqualTo _tk, _f2 isEqualTo ""]] call EEM_fnc_atCheck;

    // AT373 - fn_joinMsg carries it for that session (the server makes the holder host).
    // fn_joinMsg marks a join as pending (EEM_joinAsk): put back, so no refusal is read as ours.
    private _svJa = [missionNamespace getVariable "EEM_joinAsk"];
    private _jm = ["sess_at372", ""] call EEM_fnc_joinMsg;
    private _jm2 = ["sess_at372b", ""] call EEM_fnc_joinMsg;
    missionNamespace setVariable ["EEM_joinAsk", _svJa select 0];
    ["AT373.joinCarriesCreatorToken", (_jm isEqualType createHashMap) && {(_jm getOrDefault ["creatorToken", ""]) isEqualTo _tk} && {!("creatorToken" in _jm2)}, format ["join of the session carries it %1, other join does not %2", (_jm getOrDefault ["creatorToken", ""]) isEqualTo _tk, !("creatorToken" in _jm2)]] call EEM_fnc_atCheck;

    // AT374 - "take": the reserved seat's id becomes this game's id before the first connect.
    private _tkOk = ["take", createHashMapFromArray [["sessionId", "sess_at374"], ["seat", createHashMapFromArray [["clientId", "ent_at374seat0000"], ["resumeToken", _tk]]]]] call EEM_fnc_intentSeat;
    private _idNow = uiNamespace getVariable ["EEM_instanceId", ""];
    private _tkNo = ["take", createHashMapFromArray [["sessionId", "sess_at374"]]] call EEM_fnc_intentSeat;
    uiNamespace setVariable ["EEM_instanceId", _svId select 0];
    uiNamespace setVariable ["EEM_intent", _svIn select 0];
    uiNamespace setVariable ["EEM_creatorTokens", _svCt select 0];
    ["AT374.intentSeatTake", (_tkOk isEqualTo true) && {_idNow isEqualTo "ent_at374seat0000"} && {_tkNo isEqualTo false}, format ["seat taken %1 id %2, no seat %3", _tkOk, _idNow, _tkNo]] call EEM_fnc_atCheck;

    true
