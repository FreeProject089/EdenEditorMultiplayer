    // Seat a unit in a vehicle: the "x.crew" attribute received from the network.
    //   [unit, value] call EEM_fnc_crewApply  ->  bool (true = the unit reads back that seat, or nothing was needed)
    // value = [vehicleUuid, role, cargoIndex, turretPath] as fn_crewRead produces it; an empty
    // vehicleUuid takes the unit out. A vehicle not present yet parks the seat in EEM_parkedCrew
    // (replayed after each remote create, dropped after 60 s), so creation order does not matter.
    // Whether moveIn* seats an Eden placeholder unit has not been checked in the engine; the
    // read-back is logged either way.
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
                if (_role == "driver") then { _unit moveInDriver _veh; };
                if (_role == "commander") then { _unit moveInCommander _veh; };
                if (_role == "gunner") then { _unit moveInGunner _veh; };
                if (_role == "turret") then { _unit moveInTurret [_veh, _path]; };
                // Two guarded ifs rather than an if/else around a write (AGENTS.md §4.7).
                if ((_role == "cargo") && {_ci >= 0}) then { _unit moveInCargo [_veh, _ci]; };
                if ((_role == "cargo") && {_ci < 0}) then { _unit moveInCargo _veh; };
                private _now = [_unit] call EEM_fnc_crewRead;
                _ok = (_now isEqualTo [_vu, _role, _ci, _tp]);
                diag_log text format ["[EEM] crewApply unit=%1 want=%2 now=%3 ok=%4", _uid, _val, _now, _ok];
            };
        };
    };
    if ((_uid != "") && {_ok}) then { [_uid, "Object"] call EEM_fnc_baselineSet; };
    _ok
