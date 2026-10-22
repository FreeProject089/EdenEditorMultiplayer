    // Send this client's presence (K3): camera, selection, entity under edit.
    //
    //   call EEM_fnc_presenceTick      from the pump, about every 0.25 s
    //
    // At most 4 Hz, and only ON CHANGE: a camera that moved more than half a metre
    // or turned more than about a degree, a different selection, a different
    // entity under edit, a new name or colour. An idle client still sends one
    // frame every 2 s, because receivers fade a peer out after 5 s of silence
    // (fn_presenceBuild) and an idle collaborator must not look like a departed one.
    //
    // The selection is not re-read every tick: the OnSelectionChange handler sets
    // EEM_selDirty, and only then are the entities turned into uuids (capped at 64).
    // applyBusy, not the raw counter: it resets a depth stranded by an apply that threw.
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
    // Soft locks: let go of what is no longer selected (fn_lockSweep).
    [_uuids] call EEM_fnc_lockSweep;
    // get3DENCamera returns the camera OBJECT, not an array: position and
    // direction are read from it.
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
    // Rounded before sending: the frame goes to every peer on every fan-out.
    private _cpR = _cp apply { (round (_x * 100)) / 100 };
    private _vdR = _vd apply { (round (_x * 1000)) / 1000 };
    [_uuids, [_cpR, _vdR], _editing] call EEM_fnc_sendPresence;
    // For the Sync check (dock, Settings): when and how often this client sent presence.
    missionNamespace setVariable ["EEM_presTxAt", _now];
    missionNamespace setVariable ["EEM_presTxCount", (missionNamespace getVariable ["EEM_presTxCount", 0]) + 1];
    true
