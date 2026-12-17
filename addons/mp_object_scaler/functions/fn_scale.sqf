    // Refresh for Multiplayer Object Scaler's PHEN_MP_ObjectScale (Object, typeName NUMBER) after a
    // remote write. The mod's functions are globals of its CBA XEH preInit, which in Eden runs
    // about 6 s after Eden opens (measured 2026-12-09: init3DEN 16:37:37, CBA PreInit 16:37:43),
    // and again after each preview. A write in that window (a join's snapshot) found them
    // undefined. This sets the scale directly, as the mod's own Eden branch does; the mod's
    // ApplyScale, when defined, then adds its drag and attribute handlers.
    //   [entity, value] call EEM_addon_mp_object_scaler_fnc_scale  ->  bool
    if ((count _this) < 2) exitWith { diag_log "[EEM] addon mp_object_scaler scale SKIP (needs [entity, value])"; false };
    private _o = _this select 0;
    private _v = _this select 1;
    if (!(_o isEqualType objNull)) exitWith { diag_log "[EEM] addon mp_object_scaler scale SKIP (not an object)"; false };
    if (isNull _o) exitWith { diag_log "[EEM] addon mp_object_scaler scale SKIP (object is null)"; false };
    if (!(_v isEqualType 0)) exitWith { diag_log text format ["[EEM] addon mp_object_scaler scale SKIP (value is %1, not a number)", typeName _v]; false };
    if (!((_v > 0) && {_v < 1000})) exitWith { diag_log text format ["[EEM] addon mp_object_scaler scale SKIP (scale %1 outside 0..1000)", _v]; false };
    _o setObjectScale _v;
    true
