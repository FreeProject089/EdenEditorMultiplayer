    // Desync auto-heal, step 1: ask the server for its per-entity digests.
    //
    //   call EEM_fnc_healStart        called on sync.mismatch (fn_dispatchMsg)
    //
    // The whole flow, all additive protocol (v:1):
    //   healStart      -> sync.digests {revision, offset, limit, attrs}
    //   healOnDigests  <- sync.digests.page {entries:[{id,d}], done}   (paged)
    //                  -> sync.entities {ids}   for the entities that differ only
    //   healOnEntities <- sync.entities.page {entities, absent}
    //   healFinish     -> repairs through EEM_fnc_applySingle (capture is
    //                     suspended there, so NOTHING echoes back to the server)
    //                     and logs "[EEM] heal: N entities repaired".
    //
    // Never wipes the scenario: converged entities are not touched, and a local
    // entity the server does not know is only deleted when this client has no op of
    // its own on it (it may be a create still in flight).
    //
    // Rate limit: one heal per 30 s here (the server also refuses a second digest
    // walk inside 5 s). A busy heal older than 25 s is abandoned and may restart.
    private _now = diag_tickTime;
    private _st = missionNamespace getVariable ["EEM_heal", createHashMap];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _busy = _st getOrDefault ["busy", false];
    private _age = _now - (_st getOrDefault ["at", -1000]);
    private _since = _now - (missionNamespace getVariable ["EEM_healLastAt", -1000]);
    private _attrs = ["name", "description"];
    if (_sid == "") exitWith {
        diag_log "[EEM] heal: skipped, not in a session";
        false
    };
    if (_busy && {_age < 25}) exitWith {
        diag_log text format ["[EEM] heal: skipped, a heal is already running (%1 s old)", _age];
        false
    };
    if (_since < 30) exitWith {
        diag_log text format ["[EEM] heal: rate-limited, last heal %1 s ago (min 30)", _since];
        false
    };
    if ((missionNamespace getVariable ["EEM_applyDepth", 0]) > 0) exitWith {
        diag_log "[EEM] heal: skipped, an apply is in progress";
        false
    };
    missionNamespace setVariable ["EEM_healLastAt", _now];
    _st = createHashMap;
    _st set ["busy", true];
    _st set ["at", _now];
    _st set ["rev", _rev];
    _st set ["server", createHashMap];
    _st set ["want", []];
    _st set ["extra", []];
    _st set ["queue", []];
    _st set ["repaired", 0];
    missionNamespace setVariable ["EEM_heal", _st];
    diag_log text format ["[EEM] heal: start rev=%1", _rev];
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "sync.digests"], ["sessionId", _sid], ["revision", _rev], ["offset", 0], ["limit", 200], ["attrs", _attrs]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    true
