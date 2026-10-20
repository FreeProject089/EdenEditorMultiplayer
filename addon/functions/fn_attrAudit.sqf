    // Diagnostic: write to the RPT what generic sync sees on the SELECTED entities.
    //
    //   call EEM_fnc_attrAudit  ->  number of attributes that read back a value
    //
    // For every selected entity (up to 3): its kind and class, how many properties the
    // config spec lists, then one line per property that reads back a value:
    //   [EEM] attrAudit <uuid> <class> <property> code=<bool> type=<kind of value> size=<chars>
    // plus the layer. This is how to settle, in a real Eden, which property names carry
    // the inventory (ammoBox / unitLoadout), the vehicle appearance and a mod attributes:
    // select the entity, run `call EEM_fnc_attrAudit` from the debug console, read the RPT.
    // Values themselves are not logged (a loadout or an init text can be large or private).
    private _n = 0;
    private _seen = 0;
    {
        private _sel = get3DENSelected _x;
        if (!isNil "_sel") then {
            {
                if (_seen < 3) then {
                    _seen = _seen + 1;
                    private _ent = _x;
                    private _uuid = [get3DENEntityID _ent] call EEM_fnc_uuidOfEden;
                    private _kind = "Object";
                    if (!(_ent isEqualType objNull)) then { _kind = ([_ent] call EEM_fnc_resolveAny) select 0; };
                    private _cls = "";
                    if (_ent isEqualType objNull) then { _cls = typeOf _ent; };
                    private _spec = [_kind, _cls] call EEM_fnc_attrSpec;
                    diag_log text format ["[EEM] attrAudit %1 kind=%2 class=%3 spec=%4 properties", _uuid, _kind, _cls, count _spec];
                    {
                        private _prop = _x select 0;
                        private _v = [_ent, _prop, []] call EEM_fnc_attrOr;
                        if (!(_v isEqualTo [])) then {
                            _n = _n + 1;
                            diag_log text format ["[EEM] attrAudit %1 %2 %3 code=%4 type=%5 size=%6 plain=%7", _uuid, _cls, _prop, _x select 1, typeName _v, count (str _v), [_v] call EEM_fnc_genValid];
                        };
                    } forEach _spec;
                    diag_log text format ["[EEM] attrAudit %1 layer=%2", _uuid, [_ent] call EEM_fnc_layerPath];
                };
            } forEach _sel;
        };
    } forEach ["Object", "Trigger", "Logic", "Waypoint", "Marker"];
    diag_log text format ["[EEM] attrAudit done: %1 attributes read back a value on %2 entit(ies)", _n, _seen];
    _n
