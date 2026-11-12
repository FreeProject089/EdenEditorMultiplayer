    // Where a unit sits in a vehicle, as the value of the extension attribute "crew".
    //
    //   [unit] call EEM_fnc_crewRead  ->  [] when the unit is not in a registered vehicle,
    //                                     else [vehicleUuid, role, cargoIndex, turretPath]
    //
    // role is the word fullCrew uses: "driver", "commander", "gunner", "turret", "cargo".
    // cargoIndex is -1 outside a cargo seat; turretPath is the path as text ("0,1"), "" for none, so the
    // whole value is a flat list of 4 scalars (fn_extValid, and the server accepts it as an "x." value).
    // Eden models no crew connection (Cfg3DEN >> Connections has Group, Sync, RandomStart, TriggerOwner,
    // WaypointActivation only, read from 3den.pbo), so the seat travels as an attribute of the UNIT, like
    // the group leader does (x.leader), not as a link.
    // UNMEASURED in the engine (0.4.6): that objectParent and fullCrew answer for a unit placed in a vehicle
    // in Eden. If they do not, this returns [] and nothing is synced (no harm). The first seat found is
    // logged with its raw shape, once.
    params ["_unit"];
    if (!(_unit isEqualType objNull)) exitWith { [] };
    if (isNull _unit) exitWith { [] };
    if (!(_unit isKindOf "CAManBase")) exitWith { [] };
    private _veh = objectParent _unit;
    if (isNull _veh) exitWith { [] };
    private _vu = [(get3DENEntityID _veh)] call EEM_fnc_uuidOfEden;
    if (_vu == "") exitWith {
        if (missionNamespace getVariable ["EEM_debug", false]) then { diag_log "[EEM] crewRead: the vehicle has no uuid yet, crew not read"; };
        []
    };
    private _role = "cargo";
    private _ci = -1;
    private _tp = "";
    private _found = false;
    {
        if ((_x select 0) isEqualTo _unit) then {
            _found = true;
            _role = _x select 1;
            _ci = _x select 2;
            _tp = (_x select 3) joinString ",";
            if (!(missionNamespace getVariable ["EEM_crewShapeLogged", false])) then {
                missionNamespace setVariable ["EEM_crewShapeLogged", true];
                diag_log text format ["[EEM] crewRead: raw fullCrew entry=%1 (first use, to be measured)", _x];
            };
        };
    } forEach (fullCrew [_veh, "", true]);
    if (!_found) exitWith {
        diag_log text format ["[EEM] crewRead: the unit is in a vehicle (%1) but fullCrew does not list it", _vu];
        []
    };
    if (!(_role isEqualType "")) then { _role = "cargo"; };
    if (!(_ci isEqualType 0)) then { _ci = -1; };
    [_vu, _role, _ci, _tp]
