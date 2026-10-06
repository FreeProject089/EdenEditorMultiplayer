    // Release the automatic (soft) locks I no longer need.
    //
    //   [selectedUuids] call EEM_fnc_lockSweep      from fn_presenceTick (~4 Hz)
    //
    // The server takes a soft lock for me on my first accepted edit of an entity
    // (and drops it after 15 s without an edit). This is the client half: a lock I
    // hold on an entity that is no longer selected and that I have not edited for 3 s
    // is released at once, instead of waiting for the idle timeout. At most one
    // pass per second, and a release is not repeated for 5 s.
    params [["_sel", [], [[]]]];
    private _now = diag_tickTime;
    if ((_now - (missionNamespace getVariable ["EEM_lockSweepAt", -10])) < 1) exitWith { false };
    missionNamespace setVariable ["EEM_lockSweepAt", _now];
    private _locks = missionNamespace getVariable ["EEM_lockCache", []];
    if (!(_locks isEqualType [])) exitWith { false };
    if ((count _locks) == 0) exitWith { false };
    if ((_now - (missionNamespace getVariable ["EEM_editingAt", -100])) < 3) exitWith { false };
    private _me = missionNamespace getVariable ["EEM_clientId", ""];
    private _rel = missionNamespace getVariable ["EEM_lockRel", createHashMap];
    private _uuid = "";
    private _n = 0;
    missionNamespace setVariable ["EEM_lockRel", _rel];
    {
        if (_x isEqualType createHashMap) then {
            _uuid = _x getOrDefault ["entityId", ""];
            if (((_x getOrDefault ["clientId", ""]) == _me) && {_uuid isEqualType ""} && {_uuid != ""} && {!(_uuid in _sel)} && {(_now - (_rel getOrDefault [_uuid, -100])) > 5}) then {
                _rel set [_uuid, _now];
                [_uuid] call EEM_fnc_lockRelease;
                _n = _n + 1;
            };
        };
    } forEach _locks;
    if ((count _rel) > 200) then { missionNamespace setVariable ["EEM_lockRel", createHashMap]; };
    if (_n > 0) then { diag_log text format ["[EEM] lockSweep: released %1 lock(s) on deselect", _n]; };
    true
