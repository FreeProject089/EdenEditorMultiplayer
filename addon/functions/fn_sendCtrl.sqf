    // Send a control message, with the envelope built by hand.
    //   [kind, extraJson] call EEM_fnc_sendCtrl    extraJson: ',"key":value...' or ""
    // _extra is a ready JSON fragment and is spliced in as is: every value a caller puts in
    // it must go through EEM_fnc_jsonEscape (the menuBranch* callers do).
    params ["_kind", "_extra"];
    if (isNil "_extra") then { _extra = ""; };
    private _sid = call EEM_fnc_actSid;
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    if (!(_cid isEqualType "")) then { _cid = ""; };
    if ((_sid == "") || {_sid == "default"} || {_cid == ""}) exitWith {
        diag_log text format ["[EEM] sendCtrl %1 refused: no session (sid=%2) or no clientId, nothing sent", _kind, _sid];
        false
    };
    // The session id comes from a server frame: escaped like any other string.
    private _body = format ['{"v":1,"kind":"%1","sessionId":"%2","clientId":"%3"%4}',
        ([_kind] call EEM_fnc_jsonEscape), ([_sid] call EEM_fnc_jsonEscape), ([_cid] call EEM_fnc_jsonEscape), _extra];
    ["EEM", "send", [_body]] call EEM_fnc_extCall;
