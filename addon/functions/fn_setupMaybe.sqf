    // Opens the first-start setup when it is due and nothing else is under way.
    //   [where] call EEM_fnc_setupMaybe  ->  true when it opened ("eden" or "main", for the log)
    private _where = "";
    if ((count _this) > 0) then { _where = _this select 0; };
    private _busy = ((uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true)
        || {(uiNamespace getVariable ["EEM_intentEdenRunning", false]) isEqualTo true}
        || {(missionNamespace getVariable ["EEM_joined", false]) isEqualTo true}
        || {(missionNamespace getVariable ["EEM_sessionId", ""]) != ""}
        || {!isNil {missionNamespace getVariable "EEM_atStep"}};
    private _v = profileNamespace getVariable ["EEM_setupVersion", 0];
    if (!([_v, _busy] call EEM_fnc_setupNeeded)) exitWith {
        diag_log text format ["[EEM] setupMaybe(%1): not shown (version %2, busy %3)", _where, _v, _busy];
        false
    };
    diag_log text format ["[EEM] setupMaybe(%1): first start, opening the setup", _where];
    [] call EEM_fnc_setupOpen
