    // The generic attributes a create op carries, so a paste or a duplicate arrives
    // complete (inventory, loadout, vehicle appearance, module settings, layer).
    //   [entity, kind, class, uuid] call EEM_fnc_genForCreate  ->  HashMap  "a."+name -> value
    // Bounded to 100 attributes and about 8000 characters of JSON: a large create op was
    // lost on a vehicle paste. What does not fit is left out of genBase, so the next
    // fn_genCapture sends it as separate attribute ops. What fits is recorded in genBase here.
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
