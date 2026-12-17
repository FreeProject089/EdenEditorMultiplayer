    // This PC's consent to run the scripts a session shares, and the code gate that follows from it.
    //   ["get"] call EEM_fnc_codeConsent          ->  bool: this PC accepted scripts for the current server + session
    //   ["answered"] call EEM_fnc_codeConsent     ->  bool: this PC has answered for the current server + session
    //   ["set", bool] call EEM_fnc_codeConsent    ->  bool: records the choice for the current server + session, applies it
    //   ["apply"] call EEM_fnc_codeConsent        ->  bool: recomputes EEM_allowInit and tells the extension
    //   ["ask"] call EEM_fnc_codeConsent          ->  bool: asks in the dock footer when it has to (once per game and key)
    //   ["key"] call EEM_fnc_codeConsent          ->  string: "<server address>|<session id>" ("" outside a session)
    // The session's allowInit (EEM_allowInitServer, set by fn_applySessionSettings) only SHARES scripts. Whether they
    // run on this PC is this PC's call: EEM_allowInit, which fn_attrAllowed, fn_extWrite, fn_genWrite and friends
    // read, is the server's flag AND this consent. Off until answered. The host turning code sync on is the host's
    // own consent (fn_codeSyncSet records it). Kept in profileNamespace (survives a preview and a restart, AGENTS.md
    // 4.26), 50 entries at most, oldest dropped. The extension is told each time (mfile.allowCode): it writes no
    // shared .sqf/.ext/reference file without it, whatever the server's manifest says.
    params [["_mode", "apply", [""]], ["_val", false, [true]]];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _url = uiNamespace getVariable ["EEM_connUrl", ""];
    if (!(_url isEqualType "")) then { _url = ""; };
    private _key = "";
    if ((_sid isEqualType "") && {_sid != ""}) then { _key = format ["%1|%2", toLower _url, _sid]; };
    if (_mode == "key") exitWith { _key };
    private _list = profileNamespace getVariable ["EEM_codeConsent", []];
    if (!(_list isEqualType [])) then { _list = []; };
    private _idx = _list findIf { (_x isEqualType []) && {(count _x) == 2} && {(_x select 0) isEqualTo _key} };
    private _mine = (_key != "") && {_idx >= 0} && {((_list select _idx) select 1) isEqualTo true};
    if (_mode == "get") exitWith { _mine };
    if (_mode == "answered") exitWith { (_key != "") && {_idx >= 0} };
    private _srv = (missionNamespace getVariable ["EEM_allowInitServer", false]) isEqualTo true;
    if (_mode == "ask") exitWith {
        if (!is3DEN) exitWith { false };
        if ((!_srv) || {_key == ""} || {_idx >= 0}) exitWith { false };
        private _asked = uiNamespace getVariable ["EEM_codeAskedKeys", []];
        if (!(_asked isEqualType [])) then { _asked = []; };
        if (_key in _asked) exitWith { false };
        private _cf = uiNamespace getVariable ["EEM_dockConfirm", []];
        if ((_cf isEqualType []) && {(count _cf) >= 4} && {(diag_tickTime - (_cf select 2)) < 60}) exitWith {
            diag_log "[EEM] codeConsent: another question is open in the dock, asking about scripts later";
            false
        };
        _asked pushBack _key;
        uiNamespace setVariable ["EEM_codeAskedKeys", _asked];
        ["info", "session", "code consent asked", ["sid", _sid]] call EEM_fnc_log;
        if (!isNil "EEM_fnc_dockShow") then { [true] call EEM_fnc_dockShow; };
        [(["dock.code.ask"] call EEM_fnc_tr), "codeAcceptGo", _key] call EEM_fnc_dockConfirm;
        true
    };
    if ((_mode == "set") && {_key == ""}) exitWith {
        diag_log "[EEM] codeConsent: not in a session, the choice is not stored";
        false
    };
    if (_mode == "set") then {
        if (_idx >= 0) then { _list deleteAt _idx; };
        _list pushBack [_key, _val isEqualTo true];
        if ((count _list) > 50) then { _list deleteRange [0, (count _list) - 50]; };
        profileNamespace setVariable ["EEM_codeConsent", _list];
        saveProfileNamespace;
        _mine = _val isEqualTo true;
        ["info", "session", "code consent", ["sid", _sid, "accepted", _mine]] call EEM_fnc_log;
    };
    if (!(_mode in ["set", "apply"])) exitWith {
        diag_log text format ["[EEM] codeConsent: unknown mode %1", _mode];
        false
    };
    private _was = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    private _eff = _srv && _mine;
    missionNamespace setVariable ["EEM_allowInit", _eff];
    if (_key != "") then {
        ["EEM", "mfile.allowCode", [(["0", "1"] select _mine), _sid]] call EEM_fnc_extCall;
    };
    if (!(_eff isEqualTo _was)) then {
        ["info", "session", "code gate", ["server", _srv, "accepted", _mine, "effective", _eff]] call EEM_fnc_log;
    };
    // Accepted after the fact (not the host flipping the session): send the init text already held, and fetch
    // what was skipped while it was off here.
    if ((_mode == "set") && {_eff} && {!_was} && {(missionNamespace getVariable ["EEM_joined", false]) isEqualTo true} && {(missionNamespace getVariable ["EEM_allowInitKnown", false]) isEqualTo true}) then {
        [] call EEM_fnc_codeSweep;
        if (is3DEN) then { ["codeAccepted"] call EEM_fnc_resync; };
    };
    uiNamespace setVariable ["EEM_codeSyncInfo", call EEM_fnc_codeSyncInfo];
    _eff
