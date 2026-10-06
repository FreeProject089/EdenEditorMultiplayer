    // Desync auto-heal, step 3: the authoritative state of the divergent entities.
    //
    //   [_m] call EEM_fnc_healOnEntities     from sync.entities.page
    //
    // Applies each entity (healApplyEntity), then asks for the next chunk of up to
    // 40, or finishes when none is left.
    params [["_m", createHashMap, [createHashMap]]];
    private _st = missionNamespace getVariable ["EEM_heal", createHashMap];
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    private _rev = _m getOrDefault ["revision", -1];
    private _ents = _m getOrDefault ["entities", []];
    private _queue = _st getOrDefault ["queue", []];
    private _n = 0;
    private _chunk = [];
    private _rest = [];
    if (!(_st getOrDefault ["busy", false])) exitWith {
        diag_log "[EEM] heal: entities page ignored (no heal running)";
        false
    };
    if (_rev != (_st getOrDefault ["rev", -2])) exitWith {
        diag_log text format ["[EEM] heal: entities page for rev %1 ignored (heal is at %2)", _rev, _st getOrDefault ["rev", -2]];
        false
    };
    if (!(_ents isEqualType [])) then { _ents = []; };
    {
        if (_x isEqualType createHashMap) then {
            if ([_x] call EEM_fnc_healApplyEntity) then { _n = _n + 1; };
        };
    } forEach _ents;
    _st set ["repaired", (_st getOrDefault ["repaired", 0]) + _n];
    if ((count _queue) == 0) exitWith {
        [] call EEM_fnc_healFinish;
        true
    };
    _chunk = _queue select [0, 40];
    _rest = _queue select [(count _chunk), (count _queue) - (count _chunk)];
    _st set ["queue", _rest];
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "sync.entities"], ["sessionId", _sid], ["revision", _rev], ["ids", _chunk]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    true
