    // The generic attributes a create op carries, so a paste or a duplicate arrives
    // complete (inventory, loadout, vehicle appearance, module settings, layer).
    //
    //   [entity, kind, class, uuid] call EEM_fnc_genForCreate  ->  HashMap  "a."+name -> value
    //
    // Bounded: at most 100 attributes and about 8000 characters of JSON (an op of 20+ KB was lost on a vehicle paste, 2026-10-20; the rest follows as attribute ops) in all, so the create op
    // stays under the server 32 KB op limit. What does not fit is simply not recorded in
    // genBase, so the next capture (fn_genCapture) sends it as separate attribute ops.
    // The entity genBase entry is written here: the create already carries these values.
    params ["_ent", "_kind", "_class", "_uuid"];
    private _out = createHashMap;
    if (!(missionNamespace getVariable ["EEM_genOn", true])) exitWith { _out };
    private _cur = [_ent, _kind, _class] call EEM_fnc_genRead;
    private _kept = createHashMap;
    private _used = 0;
    {
        private _sz = count ([_y] call EEM_fnc_valToJson);
        if (((_used + _sz) < 8000) && {((count _kept) < 100)}) then {
            _out set [("a." + _x), _y];
            _kept set [_x, _y];
            _used = _used + _sz;
        };
    } forEach _cur;
    private _gb = missionNamespace getVariable ["EEM_genBase", createHashMap];
    missionNamespace setVariable ["EEM_genBase", _gb];
    _gb set [_uuid, _kept];
    _out
