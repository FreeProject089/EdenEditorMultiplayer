    // Put a safety copy (fn_safetyCopy) back into this Eden, as new entities. In a session they
    // are then sent like anything placed by hand.
    //   [id] call EEM_fnc_safetyRestore  ->  number of entities created
    //   [] call EEM_fnc_safetyRestore    ->  the list for a UI: [[id, time, why, world, mission, count], ...]
    params [["_id", "", [""]]];
    private _copies = profileNamespace getVariable ["EEM_safetyCopies", []];
    if (!(_copies isEqualType [])) then { _copies = []; };
    if (_id == "") exitWith { _copies apply { _x select [0, 6] } };
    if (!is3DEN) exitWith { diag_log "[EEM] safetyRestore: not in Eden"; 0 };
    private _i = _copies findIf { (_x select 0) isEqualTo _id };
    if (_i < 0) exitWith { diag_log text format ["[EEM] safetyRestore: no copy %1", _id]; 0 };
    private _c = _copies select _i;
    if (!([_c select 3] call EEM_fnc_safetyHere)) exitWith {
        diag_log text format ["[EEM] safetyRestore: copy %1 is for %2, this Eden is on %3", _id, _c select 3, worldName];
        systemChat (["msg.safetyOtherWorld", _id, _c select 3] call EEM_fnc_tr);
        0
    };
    private _made = 0;
    collect3DENHistory {
        {
            _x params ["_ci", "_kind", "_cls", "_pos", "_rot", "_name", "_init", "_lay", "_ext"];
            if ((_cls isEqualType "") && {_cls != ""} && {_pos isEqualType []} && {(count _pos) == 3}) then {
                private _e = create3DENEntity [_kind, _cls, _pos, true];
                private _ok = false;
                if (!isNil "_e") then {
                    if ((_e isEqualType objNull) && {!isNull _e}) then { _ok = true; };
                    if ((_e isEqualType "") && {_e != ""}) then { _ok = true; };
                };
                if (_ok) then {
                    _made = _made + 1;
                    if ((_rot isEqualType []) && {(count _rot) == 3}) then {
                        if (_e isEqualType "") then { _e set3DENAttribute ["rotation", _rot select 2]; } else { _e set3DENAttribute ["rotation", _rot]; };
                    };
                    if ((_name isEqualType "") && {_name != ""}) then { _e set3DENAttribute ["name", _name]; };
                    if ((_init isEqualType "") && {_init != ""}) then { _e set3DENAttribute ["init", _init]; };
                    if ((_lay isEqualType "") && {_lay != ""} && {_e isEqualType objNull}) then { [_e, _lay] call EEM_fnc_layerApply; };
                    if (_ext isEqualType []) then {
                        {
                            if ((_x isEqualType []) && {(count _x) == 2} && {((_x select 0) isEqualType "")}) then {
                                _e set3DENAttribute [(_x select 0), (_x select 1)];
                            };
                        } forEach _ext;
                    };
                };
            };
        } forEach (_c select 6);
    };
    diag_log text format ["[EEM] safetyRestore: %1 put back %2 of %3 entities", _id, _made, _c select 5];
    systemChat (["msg.safetyRestored", _id, _made] call EEM_fnc_tr);
    _made
