    // Whether the server this game talks to announced a feature: the `features` list of its last
    // session.state, which fn_onSessionState keeps together with the address it came from.
    //   [name] call EEM_fnc_srvFeature  ->  bool
    // A list remembered for another address does not count: connecting elsewhere must not inherit it.
    // The names this addon waits for (docs/dev/protocol.md): "consolePass" (console.pass, the
    // Manage in the console card) and "identity" (idToken on session.join, fn_idSecret). A server
    // that does not announce one gets nothing new from this game, not even a question. One exception:
    // the first join to an address never met asks for an identity secret (fn_idSecret).
    params [["_f", "", [""]]];
    if (_f == "") exitWith { false };
    private _url = uiNamespace getVariable ["EEM_connUrl", ""];
    private _fu = missionNamespace getVariable ["EEM_serverFeaturesUrl", ""];
    if ((!(_url isEqualType "")) || {!(_fu isEqualType "")} || {_url == ""}) exitWith { false };
    if (!(_url isEqualTo _fu)) exitWith { false };
    private _fts = missionNamespace getVariable ["EEM_serverFeatures", []];
    if (!(_fts isEqualType [])) exitWith { false };
    _f in _fts
