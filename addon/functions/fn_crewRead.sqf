    // Where a unit sits in a vehicle, as the value of the extension attribute "crew".
    //   [unit] call EEM_fnc_crewRead  ->  [] when the unit is not in a registered vehicle,
    //                                     else [vehicleUuid, role, cargoIndex, turretPath]
    // role is the fullCrew word. cargoIndex is -1 outside cargo; turretPath is text ("0,1"), so the
    // value stays a flat list of 4 scalars that fn_extValid and the server accept as an "x." value.
    // Eden has no crew connection type, so the seat travels as an attribute of the unit, like x.leader.
    // Whether objectParent / fullCrew answer for an Eden unit has not been checked in the engine; if
    // not, this returns [] and nothing syncs. The first raw fullCrew entry is logged once.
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
