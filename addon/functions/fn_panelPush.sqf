    // Unsolicited SQF -> page message: EEMP._push(channel, base64(json)).
    //   ["toast", createHashMapFromArray [["text", "hi"]]] call EEM_fnc_panelPush;
    // The payload is base64 because format[] splices it into JavaScript source: a quote
    // or newline in a player name would otherwise be code injection into the page.
    // Queued (bounded) until the page says HELLO; the engine silently drops ExecJS sent
    // before the bridge exists. Channel names are addon constants, still checked to be a
    // plain token.
    params [["_channel", "", [""]], "_payload"];
    if (isNil "_payload") then { _payload = ""; };
    private _ctrl = uiNamespace getVariable ["EEM_panelCtrl", controlNull];
    if (isNull _ctrl) exitWith {
        if (_channel != "dirty") then {
            diag_log text format ["[EEM] panelPush: no panel is open, dropped %1", _channel];
        };
        false
    };
    if (_channel == "") exitWith {
        diag_log "[EEM] panelPush: empty channel, dropped";
        false
    };
    private _ok = true;
    {
        private _code = _x;
        private _good = ((_code >= 97) && {_code <= 122}) || {(_code >= 48) && {_code <= 57}} || {_code == 46};
        if (!_good) then { _ok = false; };
    } forEach (toArray _channel);
    if (!_ok) exitWith {
        diag_log text format ["[EEM] panelPush: channel %1 is not a plain token, dropped", _channel];
        false
    };
    private _json = [_payload] call EEM_fnc_valToJson;
    if (!(uiNamespace getVariable ["EEM_panelReady", false])) exitWith {
        private _q = uiNamespace getVariable ["EEM_panelQueue", []];
        if ((count _q) < 60) then {
            _q pushBack [_channel, _json];
            uiNamespace setVariable ["EEM_panelQueue", _q];
        } else {
            diag_log text format ["[EEM] panelPush: queue full before HELLO, dropped %1", _channel];
        };
        false
    };
    private _b64 = _ctrl ctrlWebBrowserAction ["ToBase64", _json];
    _ctrl ctrlWebBrowserAction ["ExecJS", format ["window.EEMP && EEMP._push('%1','%2');", _channel, _b64]];
    true
