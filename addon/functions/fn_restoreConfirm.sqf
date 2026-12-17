    // A version restore the server held back because it empties or halves the mission.
    //   [error frame] call EEM_fnc_restoreConfirm     records it and tells the player
    //   ["yes"] call EEM_fnc_restoreConfirm           sends the restore again with confirm
    //   ["no"] call EEM_fnc_restoreConfirm            forgets it
    // uiNamespace EEM_restoreConfirm (read only for the UI): [] or [revision, current, target, mode]
    // (entity counts now and in the version; mode "local" or "shared", sent back with the yes). Nothing is restored without the "yes".
    params [["_m", createHashMap, [createHashMap, ""]]];
    if (_m isEqualTo "yes") exitWith {
        private _p = uiNamespace getVariable ["EEM_restoreConfirm", []];
        if ((count _p) < 3) exitWith { diag_log "[EEM] restoreConfirm: nothing waits for a confirmation"; false };
        uiNamespace setVariable ["EEM_restoreConfirm", []];
        diag_log text format ["[EEM] restoreConfirm: confirmed, restoring revision %1 (%2 -> %3 entities)", _p select 0, _p select 1, _p select 2];
        private _a = createHashMapFromArray [["rev", _p select 0], ["confirm", true]];
        if (((count _p) > 3) && {(_p select 3) isEqualTo "local"}) then { _a set ["mode", "local"]; };
        [_a] call EEM_fnc_actSnapshotRestore;
        true
    };
    if (_m isEqualTo "no") exitWith {
        uiNamespace setVariable ["EEM_restoreConfirm", []];
        diag_log "[EEM] restoreConfirm: declined, nothing restored";
        false
    };
    if (!(_m isEqualType createHashMap)) exitWith { diag_log "[EEM] restoreConfirm: bad argument"; false };
    private _rev = _m getOrDefault ["revision", -1];
    private _cur = _m getOrDefault ["current", 0];
    private _tgt = _m getOrDefault ["target", 0];
    private _mode = _m getOrDefault ["mode", "shared"];
    if (!(_rev isEqualType 0)) then { _rev = -1; };
    if (!(_mode isEqualTo "local")) then { _mode = "shared"; };
    uiNamespace setVariable ["EEM_restoreConfirm", [_rev, _cur, _tgt, _mode]];
    diag_log text format ["[EEM] restoreConfirm: the server held back the %4 restore of revision %1 (mission %2 entities, version %3): waiting for a yes", _rev, _cur, _tgt, _mode];
    if (is3DEN) then { systemChat (["msg.restoreShrinks", _tgt, _cur] call EEM_fnc_tr); };
    true
