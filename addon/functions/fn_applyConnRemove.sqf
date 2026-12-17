    // Applies a remote connection.remove, and drops it from the connection baseline
    // so the capture does not report it back as a local change.
    //   [payload] call EEM_fnc_applyConnRemove      payload = {connection, from, to}
    params ["_payload"];
    private _from = [(_payload get "from")] call EEM_fnc_edenAny;
    private _to = [(_payload get "to")] call EEM_fnc_edenAny;
    if (!([_from] call EEM_fnc_entAlive) || {!([_to] call EEM_fnc_entAlive)}) exitWith {
        ["warn", "apply", "link removal skipped", ["from", (_payload getOrDefault ["from", ""]), "to", (_payload getOrDefault ["to", ""]), "why", "an endpoint is unresolved"]] call EEM_fnc_log;
    };
    // A vehicle's Group link is the crew's group seen from the vehicle: removing it in Eden
    // ungroups the crew (0.6.0 receivers sent such removals by mistake). Not applied; the
    // crew's own links and x.crew carry any real change.
    if ([(_payload get "connection"), _from] call EEM_fnc_connDerived) exitWith {
        ["info", "apply", "link removal skipped", ["from", (_payload getOrDefault ["from", ""]), "to", (_payload getOrDefault ["to", ""]), "why", "vehicle group link follows the crew"]] call EEM_fnc_log;
    };
    remove3DENConnection [_payload get "connection", [_from], _to];
    if (missionNamespace getVariable ["EEM_connReady", false]) then {
        private _kv = [(_payload get "connection"), (_payload get "from"), (_payload get "to")] call EEM_fnc_connKey;
        private _cb = missionNamespace getVariable ["EEM_connBaseline", createHashMap];
        _cb deleteAt (_kv select 0);
        missionNamespace setVariable ["EEM_connBaseline", _cb];
    };
