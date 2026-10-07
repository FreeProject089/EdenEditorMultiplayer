    // The local state the page shows, as one HashMap. Sent in the HELLO
    // acknowledgement and as the answer to the page's "info" call.
    //
    // Everything here is read from missionNamespace variables the addon already
    // maintains; nothing is asked of the server (that is what ui.query is for).
    private _h = createHashMap;
    private _ver = "";
    private _leaf = configFile >> "CfgPatches" >> "EEM" >> "versionStr";
    _ver = getText _leaf;
    _h set ["addon", _ver];
    private _pv = productVersion;
    private _arma = "";
    if ((count _pv) > 3) then {
        private _av = _pv select 2;
        private _ab = _pv select 3;
        _arma = format ["%1 (%2)", _av, _ab];
    };
    _h set ["arma", _arma];
    _h set ["profile", profileName];
    private _dn = missionNamespace getVariable ["EEM_displayName", ""];
    if !(_dn isEqualType "") then { _dn = ""; };
    if (_dn == "") then { _dn = profileName; };
    _h set ["displayName", _dn];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType false) then { _on = false; };
    // "connected" for the page means the SOCKET is up, not just that the transport started.
    private _sock = missionNamespace getVariable ["EEM_wsUp", true];
    if (_sock isEqualTo false) then { _on = false; };
    _h set ["connected", _on];
    _h set ["wsError", missionNamespace getVariable ["EEM_wsErr", ""]];
    _h set ["extState", missionNamespace getVariable ["EEM_extState", "unknown"]];
    _h set ["eden", is3DEN];
    _h set ["listening", missionNamespace getVariable ["EEM_listening", false]];
    _h set ["clientId", missionNamespace getVariable ["EEM_clientId", ""]];
    _h set ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]];
    _h set ["url", missionNamespace getVariable ["EEM_menuUrl", ""]];
    _h set ["revision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _h set ["branch", missionNamespace getVariable ["EEM_branch", "main"]];
    _h set ["lang", missionNamespace getVariable ["EEM_lang", "en"]];
    _h set ["world", worldName];
    _h set ["showPeers", (missionNamespace getVariable ["EEM_showPeers", true]) isEqualTo true];
    _h set ["toasts", (missionNamespace getVariable ["EEM_toasts", true]) isEqualTo true];
    // The colour goes out as the hex string the page and the profile use (K6).
    // Older profiles stored [r,g,b] in 0..1; that is converted here, once.
    private _col = missionNamespace getVariable ["EEM_myColor", ""];
    // An unset colour is [] (no pick yet): nothing to convert, and passing it
    // on only logged "toHex needs 3 components" on every panel refresh.
    if ((_col isEqualType []) && {(count _col) < 3}) then { _col = ""; };
    if (_col isEqualType []) then {
        private _hx = ["toHex", _col] call EEM_fnc_colorHex;
        if ((_hx select 0) isEqualTo true) then { _col = _hx select 1; } else { _col = ""; };
    };
    if !(_col isEqualType "") then { _col = ""; };
    _h set ["color", _col];
    // The join code of the session THIS client created (empty for a joiner): bound to the
    // session id so a code from an earlier session is never shown for the current one.
    private _jsid = missionNamespace getVariable ["EEM_joinCodeSid", ""];
    private _jcode = "";
    if ((_jsid != "") && {_jsid == (missionNamespace getVariable ["EEM_sessionId", ""])}) then { _jcode = missionNamespace getVariable ["EEM_joinCode", ""]; };
    if !(_jcode isEqualType "") then { _jcode = ""; };
    _h set ["joinCode", _jcode];
    private _peers = missionNamespace getVariable ["EEM_presenceCache", []];
    if !(_peers isEqualType []) then { _peers = []; };
    _h set ["peers", _peers];
    _h
