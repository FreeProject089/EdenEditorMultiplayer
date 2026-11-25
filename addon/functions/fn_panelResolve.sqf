    // Answer a page CALL: EEMP._resolve(id, ok, base64(json)).
    //   [_id, true, _hashmap] call EEM_fnc_panelResolve;
    // Never queued: call ids restart when the page reloads, so a held reply could resolve
    // another call that reuses the id. A dropped reply surfaces as the page's 8 s timeout.
    params [["_id", -1, [0]], ["_ok", true, [true]], "_payload"];
    if (isNil "_payload") then { _payload = ""; };
    private _ctrl = uiNamespace getVariable ["EEM_panelCtrl", controlNull];
    if (isNull _ctrl) exitWith {
        diag_log text format ["[EEM] panelResolve: panel closed before the answer to call %1, dropped", _id];
        false
    };
    if (!(uiNamespace getVariable ["EEM_panelReady", false])) exitWith {
        diag_log text format ["[EEM] panelResolve: no HELLO yet, answer to call %1 dropped", _id];
        false
    };
    private _json = [_payload] call EEM_fnc_valToJson;
    private _b64 = _ctrl ctrlWebBrowserAction ["ToBase64", _json];
    private _flag = "false";
    if (_ok) then { _flag = "true"; };
    // toFixed 0, not str: str gives 6 significant figures and this is JS source.
    private _idStr = _id toFixed 0;
    _ctrl ctrlWebBrowserAction ["ExecJS", format ["window.EEMP && EEMP._resolve(%1,%2,'%3');", _idStr, _flag, _b64]];
    true
