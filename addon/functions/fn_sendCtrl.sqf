    params ["_kind", "_extra"];
    if (isNil "_extra") then { _extra = ""; };
    // Send a control message on the EEM wire. The addon has no generic envelope
    // encoder (only op.encode), so the envelope is built by hand here.
    // NOTE: branch names are validated server-side; no local escaping needed
    // because the character class is [A-Za-z0-9._-] (see BRANCH_RE).
    private _sid = call EEM_fnc_actSid;
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    if (!(_cid isEqualType "")) then { _cid = ""; };
    if ((_sid == "") || {_sid == "default"} || {_cid == ""}) exitWith {
        diag_log text format ["[EEM] sendCtrl %1 refused: no session (sid=%2) or no clientId, nothing sent", _kind, _sid];
        false
    };
    private _body = format ['{"v":1,"kind":"%1","sessionId":"%2","clientId":"%3"%4}',
        _kind, _sid, _cid, _extra];
    ["EEM", "send", [_body]] call EEM_fnc_extCall;
