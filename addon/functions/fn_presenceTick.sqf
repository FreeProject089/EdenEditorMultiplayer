    // Send this client's presence: camera, selection, entity under edit.
    //   call EEM_fnc_presenceTick      from the pump, about every 0.25 s
    // At most 4 Hz and only on change (camera moved > 0.5 m or turned about a degree,
    // selection, edited entity, name or colour). An idle client still sends every 2 s,
    // because receivers fade a peer after 5 s of silence.
    // The selection is re-read only when OnSelectionChange has set EEM_selDirty.
    // applyBusy rather than the raw counter: it resets a depth stranded by an apply that threw.
    if (call EEM_fnc_applyBusy) exitWith { false };
    private _now = diag_tickTime;
    if ((_now - (missionNamespace getVariable ["EEM_presSentAt", -10])) < 0.25) exitWith { false };
    private _uuids = missionNamespace getVariable ["EEM_selUuids", []];
    if (missionNamespace getVariable ["EEM_selDirty", true]) then {
        missionNamespace setVariable ["EEM_selDirty", false];
        _uuids = [];
        private _sel = call EEM_fnc_selectedAll;
        {
            if ((count _uuids) < 64) then {
                private _u = [get3DENEntityID _x] call EEM_fnc_uuidOfEden;
                if (_u != "") then { _uuids pushBack _u; };
            };
        } forEach _sel;
        missionNamespace setVariable ["EEM_selUuids", _uuids];
    };
    // Release soft locks on what is no longer selected.
    [_uuids] call EEM_fnc_lockSweep;
    // get3DENCamera returns the camera object, not a position.
    private _camObj = get3DENCamera;
    private _cp = getPosASL _camObj;
    private _vd = vectorDir _camObj;
    private _editing = "";
    if ((_now - (missionNamespace getVariable ["EEM_editingAt", -100])) < 3) then {
        _editing = missionNamespace getVariable ["EEM_editingUuid", ""];
    };
    if !(_editing isEqualType "") then { _editing = ""; };
    private _name = call EEM_fnc_myName;
    private _colHex = [missionNamespace getVariable ["EEM_myColor", []]] call EEM_fnc_colorToHex;
    private _last = missionNamespace getVariable ["EEM_presLast", []];
    private _changed = true;
    if ((count _last) == 6) then {
        _changed = false;
        if ((_cp distance (_last select 0)) > 0.5) then { _changed = true; };
        if ((_vd vectorDotProduct (_last select 1)) < 0.9998) then { _changed = true; };
        if (!(_uuids isEqualTo (_last select 2))) then { _changed = true; };
        if (!(_editing isEqualTo (_last select 3))) then { _changed = true; };
        if (!(_name isEqualTo (_last select 4))) then { _changed = true; };
        if (!(_colHex isEqualTo (_last select 5))) then { _changed = true; };
    };
    // Nothing changed: still send a heartbeat once 2 s have passed.
    if (!_changed) then {
        if ((_now - (missionNamespace getVariable ["EEM_presSentAt", -10])) >= 2) then { _changed = true; };
    };
    if (!_changed) exitWith { false };
    missionNamespace setVariable ["EEM_presSentAt", _now];
    missionNamespace setVariable ["EEM_presLast", [_cp, _vd, +_uuids, _editing, _name, _colHex]];
    // Rounded to keep the frame small: it fans out to every peer.
    private _cpR = _cp apply { (round (_x * 100)) / 100 };
    private _vdR = _vd apply { (round (_x * 1000)) / 1000 };
    [_uuids, [_cpR, _vdR], _editing] call EEM_fnc_sendPresence;
    // Read by the Sync check (dock, Settings).
    missionNamespace setVariable ["EEM_presTxAt", _now];
    missionNamespace setVariable ["EEM_presTxCount", (missionNamespace getVariable ["EEM_presTxCount", 0]) + 1];
    true
