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
    // What each record, group and waypoint of the copy became here, by place (fn_safetyCopy).
    private _ents = [];
    private _grps = [];
    private _wps = [];
    (_c param [7, [], [[]]]) params [["_cGroups", [], [[]]], ["_cWps", [], [[]]], ["_cSeats", [], [[]]], ["_cLinks", [], [[]]]];
    collect3DENHistory {
        {
            _x params ["_ci", "_kind", "_cls", "_pos", "_rot", "_name", "_init", "_lay", "_ext"];
            private _new = objNull;
            if ((_cls isEqualType "") && {_cls != ""} && {_pos isEqualType []} && {(count _pos) == 3}) then {
                private _e = create3DENEntity [_kind, _cls, _pos, true];
                private _ok = false;
                if (!isNil "_e") then {
                    if ((_e isEqualType objNull) && {!isNull _e}) then { _ok = true; };
                    if ((_e isEqualType "") && {_e != ""}) then { _ok = true; };
                };
                if (_ok) then {
                    _made = _made + 1;
                    _new = _e;
                    if ((_rot isEqualType []) && {(count _rot) == 3}) then {
                        if (_e isEqualType "") then { _e set3DENAttribute ["rotation", _rot select 2]; } else { _e set3DENAttribute ["rotation", _rot]; };
                    };
                    if ((_name isEqualType "") && {_name != ""}) then { _e set3DENAttribute ["name", _name]; };
                    if ((_init isEqualType "") && {_init != ""}) then { _e set3DENAttribute ["init", _init]; };
                    if ((_lay isEqualType "") && {_lay != ""} && {_e isEqualType objNull}) then { [_e, _lay] call EEM_fnc_layerApply; };
                    if (_ext isEqualType []) then {
                        {
                            // "crew" is no Eden attribute, and names a vehicle of the old scene: the seats are below.
                            if ((_x isEqualType []) && {(count _x) == 2} && {((_x select 0) isEqualType "")} && {(_x select 0) != "crew"}) then {
                                _e set3DENAttribute [(_x select 0), (_x select 1)];
                            };
                        } forEach _ext;
                    };
                };
            };
            _ents pushBack _new;
        } forEach (_c select 6);
        // Eden gave each unit a group of its own. The leader's becomes the group, the others join it
        // (an empty group cannot be made: AGENTS.md 4.36).
        {
            _x params ["_mem", "_li", "_gx"];
            private _men = (_mem apply { _ents param [_x, objNull] }) select { (_x isEqualType objNull) && {!isNull _x} };
            private _lead = objNull;
            if (_li >= 0) then { _lead = _ents param [_li, objNull]; };
            if ((isNull _lead) && {(count _men) > 0}) then { _lead = _men select 0; };
            private _g = grpNull;
            if (!isNull _lead) then { _g = [_lead] call EEM_fnc_unitGroup; };
            if (!isNull _g) then {
                private _others = _men - [_lead];
                if ((count _others) > 0) then { add3DENConnection ["Group", _others, _g]; };
                if (!((leader _g) isEqualTo _lead)) then { _g selectLeader _lead; };
                { [_g, "Group", _x select 0, _x select 1] call EEM_fnc_extWrite; } forEach _gx;
            };
            _grps pushBack _g;
        } forEach _cGroups;
        {
            _x params ["_gi", "_cls", "_pos", "_ext"];
            private _w = objNull;
            private _g = _grps param [_gi, grpNull];
            if (!isNull _g) then { _w = [_g, _cls, _pos] call EEM_fnc_createWaypoint; };
            if ([_w] call EEM_fnc_entAlive) then { { _w set3DENAttribute [_x select 0, _x select 1]; } forEach _ext; };
            _wps pushBack _w;
        } forEach _cWps;
        {
            _x params ["_mi", "_vi", "_role", "_ci", "_path"];
            private _man = _ents param [_mi, objNull];
            private _veh = _ents param [_vi, objNull];
            if ((!isNull _man) && {!isNull _veh}) then {
                _role = toLower _role;
                if (_role == "driver") then { _man moveInDriver _veh; };
                if (_role in ["commander", "gunner", "turret"]) then { _man moveInTurret [_veh, _path]; };
                if (_role == "cargo") then { _man moveInCargo [_veh, _ci]; };
                if (isNull (objectParent _man)) then { diag_log text format ["[EEM] safetyRestore: the %1 seat of %2 was not taken", _role, typeOf _veh]; };
            };
        } forEach _cSeats;
        private _end = {
            private _i = parseNumber (_this select [1]);
            switch (_this select [0, 1]) do {
                case "e": { _ents param [_i, objNull] };
                case "w": { _wps param [_i, objNull] };
                case "g": { _grps param [_i, grpNull] };
                default { objNull };
            }
        };
        {
            private _from = (_x select 1) call _end;
            private _to = (_x select 2) call _end;
            if (([_from] call EEM_fnc_entAlive) && {[_to] call EEM_fnc_entAlive}) then { add3DENConnection [_x select 0, [_from], _to]; };
        } forEach _cLinks;
    };
    diag_log text format ["[EEM] safetyRestore: %1 put back %2 of %3 entities, %4 groups, %5 waypoints, %6 seats, %7 links", _id, _made, _c select 5, {!isNull _x} count _grps, {[_x] call EEM_fnc_entAlive} count _wps, count _cSeats, count _cLinks];
    systemChat (["msg.safetyRestored", _id, _made] call EEM_fnc_tr);
    _made
