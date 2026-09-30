    // SQF -> page, unsolicited: EEMP._push(channel, base64(json)).
    //
    //   ["toast", createHashMapFromArray [["text", "hi"]]] call EEM_fnc_panelPush;
    //
    // The payload travels as base64 (ctrlWebBrowserAction "ToBase64") because it
    // is spliced into JavaScript source by format[]: a quote or a newline in a
    // player name would otherwise end the string literal, and that is code
    // injection into the page, not just a broken toast.
    //
    // Held in a queue until the page has said HELLO. ExecJS sent before the
    // bridge exists is silently dropped by the engine, which is the failure the
    // queue exists for. The queue is bounded: a page that never comes up must not
    // grow memory for the life of the session.
    //
    // The channel names are constants chosen by the callers in this addon
    // (toast, nav, dirty, ui.result, session.created, server.error), never a
    // value from the network, and are checked against a plain token below anyway.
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
