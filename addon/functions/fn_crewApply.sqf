    // Seat a unit in a vehicle: the "x.crew" attribute received from the network.
    //   [unit, value] call EEM_fnc_crewApply  ->  bool (true = the unit reads back that seat, or nothing was needed)
    // value = [vehicleUuid, role, cargoIndex, turretPath] as fn_crewRead produces it; an empty
    // vehicleUuid takes the unit out. A vehicle not present yet parks the seat in EEM_parkedCrew
    // (replayed after each remote create, dropped after 60 s), so creation order does not matter.
    // Eden has no script command for its own crew drag (no crew type in Cfg3DEN >> Connections,
    // no 3DEN command in the game binary), so moveIn* is the only route; BI's own
    // fn_3DENExportSQF reads Eden crews with fullCrew and writes them with moveIn*.
    // The 0.6.0 run measured nothing: the test vehicle came with a driver of its own, so the
    // driver seat was taken. A taken seat is now freed first (see below). Whether Eden keeps a
    // moveIn* seat through save and reload is not measured; the read-back is logged either way.
    params ["_unit", "_val"];
    if (!(_unit isEqualType objNull) || {isNull _unit}) exitWith {
        diag_log "[EEM] crewApply SKIP (the unit is not a live object)";
        false
    };
    private _uid = [(get3DENEntityID _unit)] call EEM_fnc_uuidOfEden;
    if (!(_val isEqualType []) || {((count _val) < 4)}) exitWith {
        diag_log text format ["[EEM] crewApply REFUSED unit=%1 (value is not a 4 element list)", _uid];
        false
    };
    private _vu = _val select 0;
    private _role = _val select 1;
    private _ci = _val select 2;
    private _tp = _val select 3;
    if (!(_vu isEqualType "") || {!(_role isEqualType "")} || {!(_ci isEqualType 0)} || {!(_tp isEqualType "")}) exitWith {
        diag_log text format ["[EEM] crewApply REFUSED unit=%1 (wrong element types)", _uid];
        false
    };
    if (_role == "") then { _role = "cargo"; };
    if (!(_role in ["driver", "commander", "gunner", "turret", "cargo"])) exitWith {
        diag_log text format ["[EEM] crewApply REFUSED unit=%1 (role '%2' is not a seat)", _uid, _role];
        false
    };
    private _ok = false;
    if (_vu == "") then {
        if (isNull (objectParent _unit)) then {
            _ok = true;
        } else {
            moveOut _unit;
            _ok = isNull (objectParent _unit);
            diag_log text format ["[EEM] crewApply unit=%1 taken out of its vehicle, ok=%2", _uid, _ok];
        };
    } else {
        private _veh = [_vu] call EEM_fnc_edenAny;
        if (!(_veh isEqualType objNull) || {isNull _veh}) then {
            private _parked = missionNamespace getVariable ["EEM_parkedCrew", []];
            if ((count _parked) < 200) then {
                _parked pushBack [_uid, _val, diag_tickTime];
                diag_log text format ["[EEM] crewApply PARKED unit=%1 (vehicle %2 not resolved yet)", _uid, _vu];
            } else {
                diag_log text format ["[EEM] crewApply DROPPED unit=%1 (200 seats already parked)", _uid];
            };
            missionNamespace setVariable ["EEM_parkedCrew", _parked];
        } else {
            private _have = [_unit] call EEM_fnc_crewRead;
            if (_have isEqualTo [_vu, _role, _ci, _tp]) then {
                _ok = true;
            } else {
                private _path = [];
                {
                    _path pushBack (parseNumber _x);
                } forEach (_tp splitString ",");
                // The wanted seat may be taken. An unregistered occupant is a crew Eden added on
                // its own (not the sender's): it is deleted. A registered one is moved out and
                // put back in any free seat; its own x.crew op, sent in the same batch by the
                // sender, seats it right. Both are logged; the occupant's baseline is re-read
                // so the move is not sent back as a local edit.
                private _occ = objNull;
                {
                    private _fu = _x select 0;
                    private _fr = toLower (_x select 1);
                    private _hit = false;
                    if ((_role == "driver") && {(_fr == "driver")}) then { _hit = true; };
                    if ((_role in ["commander", "gunner", "turret"]) && {(_fr in ["commander", "gunner", "turret"])} && {(((_x select 3) joinString ",") isEqualTo _tp)}) then { _hit = true; };
                    if ((_role == "cargo") && {(_fr == "cargo")} && {(_ci >= 0)} && {((_x select 2) isEqualTo _ci)}) then { _hit = true; };
                    if (_hit && {!isNull _fu} && {!(_fu isEqualTo _unit)}) then { _occ = _fu; };
                } forEach (fullCrew [_veh, "", true]);
                private _occU = "";
                if (!isNull _occ) then { _occU = [(get3DENEntityID _occ)] call EEM_fnc_uuidOfEden; };
                if ((!isNull _occ) && {(_occU == "")}) then {
                    private _og = group _occ;
                    delete3DENEntities [_occ];
                    // Its group too once empty, or snapshotLocal would announce it as a new group.
                    private _ogGone = false;
                    if ((!isNull _og) && {((count (units _og)) == 0)} && {(([(get3DENEntityID _og)] call EEM_fnc_uuidOfEden) == "")}) then {
                        delete3DENEntities [_og];
                        _ogGone = true;
                    };
                    diag_log text format ["[EEM] crewApply unit=%1: seat %2 held by an unregistered crew unit, deleted (its empty group deleted=%3)", _uid, _role, _ogGone];
                    _occ = objNull;
                };
                if (!isNull _occ) then {
                    diag_log text format ["[EEM] crewApply unit=%1: seat %2 held by %3, moved out first", _uid, _role, _occU];
                    moveOut _occ;
                };
                // A unit already in a seat (a seat change) leaves it first: moveIn* does not move
                // a unit between seats.
                if (!isNull (objectParent _unit)) then { moveOut _unit; };
                if (_role == "driver") then { _unit moveInDriver _veh; };
                if (_role == "commander") then { _unit moveInCommander _veh; };
                if (_role == "gunner") then { _unit moveInGunner _veh; };
                if (_role == "turret") then { _unit moveInTurret [_veh, _path]; };
                // Two guarded ifs, not an if/else, and clumsy on purpose: an if/else around a write
                // is one of the forms ruled out after fn_setAttrSafe quietly wrote nothing
                // (AGENTS.md 4.7).
                if ((_role == "cargo") && {_ci >= 0}) then { _unit moveInCargo [_veh, _ci]; };
                if ((_role == "cargo") && {_ci < 0}) then { _unit moveInCargo _veh; };
                if (!isNull _occ) then {
                    _occ moveInAny _veh;
                    if (_occU != "") then { [_occU, "Object"] call EEM_fnc_baselineSet; };
                };
                private _now = [_unit] call EEM_fnc_crewRead;
                // A cargo seat with no index (-1) is any cargo seat.
                if ((_role == "cargo") && {(_ci < 0)} && {((count _now) == 4)} && {((_now select 1) == "cargo")} && {((_now select 0) isEqualTo _vu)}) then { _now = [_vu, "cargo", -1, _tp]; };
                _ok = (_now isEqualTo [_vu, _role, _ci, _tp]);
                diag_log text format ["[EEM] crewApply unit=%1 want=%2 now=%3 ok=%4 objectParent=%5 seats=%6", _uid, _val, _now, _ok, objectParent _unit, (fullCrew [_veh, "", true]) apply { [(_x select 1), (_x select 2), (_x select 3), !isNull (_x select 0)] }];
                // Measured once more half a second later: Eden may apply a seat on the next frame.
                if (!_ok) then {
                    [_unit, _uid, _val] spawn {
                        params ["_u3", "_id3", "_v3"];
                        uiSleep 0.5;
                        diag_log text format ["[EEM] crewApply unit=%1 read back 0.5 s later=%2 (wanted %3)", _id3, [_u3] call EEM_fnc_crewRead, _v3];
                    };
                };
            };
        };
    };
    if ((_uid != "") && {_ok}) then { [_uid, "Object"] call EEM_fnc_baselineSet; };
    _ok
