    // Refresh for 3den Enhanced's ENH_objectScaling (Object, typeName NUMBER) after a remote write.
    // 3den Enhanced has no function for it: its attribute expression adds two Eden handlers and, in
    // Eden, sets the scale from a spawned "sleep 0.5" thread, which may not run (AGENTS.md 4.27) and
    // does not run at all when set3DENAttribute skips the expression. The scale is set here directly.
    //   [entity, value] call EEM_addon_3den_enhanced_fnc_scale  ->  bool
    if ((count _this) < 2) exitWith { diag_log "[EEM] addon 3den_enhanced scale SKIP (needs [entity, value])"; false };
    private _o = _this select 0;
    private _v = _this select 1;
    if (!(_o isEqualType objNull)) exitWith { diag_log "[EEM] addon 3den_enhanced scale SKIP (not an object)"; false };
    if (isNull _o) exitWith { diag_log "[EEM] addon 3den_enhanced scale SKIP (object is null)"; false };
    if (!(_v isEqualType 0)) exitWith { diag_log text format ["[EEM] addon 3den_enhanced scale SKIP (value is %1, not a number)", typeName _v]; false };
    if (!((_v > 0) && {_v < 1000})) exitWith { diag_log text format ["[EEM] addon 3den_enhanced scale SKIP (scale %1 outside 0..1000)", _v]; false };
    _o setObjectScale _v;
    true
