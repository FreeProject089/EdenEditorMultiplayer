    // The generic attributes a create op carries, so a paste or a duplicate arrives
    // complete (inventory, loadout, vehicle appearance, module settings, layer).
    //   [entity, kind, class, uuid] call EEM_fnc_genForCreate  ->  HashMap  "a."+name -> value
    // Bounded to EEM_genCreateMaxKeys (100) attributes and about 8000 characters of JSON,
    // because a large create op was lost on a vehicle paste. What does not fit stays out of
    // genBase, so the next fn_genCapture sends it as separate attribute ops. What fits is
    // recorded in genBase here.
    params ["_ent", "_kind", "_class", "_uuid"];
    private _out = createHashMap;
    if (!(missionNamespace getVariable ["EEM_genOn", true])) exitWith { _out };
    private _cur = [_ent, _kind, _class, false] call EEM_fnc_genRead;
    private _kept = createHashMap;
    private _used = 0;
    private _maxKeys = missionNamespace getVariable ["EEM_genCreateMaxKeys", 100];
    private _left = createHashMap;
    // In fn_attrSpec order (engine-native names such as unitLoadout first), not HashMap order:
    // with a mod that adds many attributes (3den Enhanced adds 145 Object attributes, 85 of them
    // not code) the loadout could be among those left out of the create.
    private _order = ([_kind, _class] call EEM_fnc_attrSpec) apply { _x select 0 };
    _order pushBack "_layer";
    // A value equal to its config default (fn_attrDefaults) is not sent at all: the receiver's Eden
    // gives the new entity the same default. It still goes into genBase, so a later change of it
    // is sent as an ordinary edit. EEM_genSkipDefaults false turns this off (AT233 measures both).
    private _defs = createHashMap;
    if ((missionNamespace getVariable ["EEM_genSkipDefaults", true]) isEqualTo true) then { _defs = [_kind, _class] call EEM_fnc_attrDefaults; };
    private _atDef = 0;
    {
        private _pk = _x;
        private _pv = _cur getOrDefault [_pk, nil];
        private _dv = _defs getOrDefault [_pk, nil];
        if ((!isNil "_pv") && {!isNil "_dv"} && {_pv isEqualTo _dv}) then {
            _kept set [_pk, _pv];
            _atDef = _atDef + 1;
            _pv = nil;
        };
        if (!isNil "_pv") then {
            private _sz = count ([_pv] call EEM_fnc_valToJson);
            if (((_used + _sz) < 8000) && {((count _out) < _maxKeys)}) then {
                _out set [("a." + _pk), _pv];
                _kept set [_pk, _pv];
                _used = _used + _sz;
            } else {
                _left set [_pk, true];
            };
        };
    } forEach _order;
    private _gb = missionNamespace getVariable ["EEM_genBase", createHashMap];
    missionNamespace setVariable ["EEM_genBase", _gb];
    _gb set [_uuid, _kept];
    // What was left out is the create's "tail": fn_genCapture sends it later and marks those ops
    // so undo treats them as part of this create (fn_undoMyLast).
    private _lo = missionNamespace getVariable ["EEM_genLeftOut", createHashMap];
    missionNamespace setVariable ["EEM_genLeftOut", _lo];
    if ((count _left) > 0) then { _lo set [_uuid, _left]; } else { if (_uuid in _lo) then { _lo deleteAt _uuid; }; };
    // For the record (and AT233): what the create carries, what follows it, what was at its default.
    missionNamespace setVariable ["EEM_genCreateLast", [count _out, count _left, _atDef]];
    _out
