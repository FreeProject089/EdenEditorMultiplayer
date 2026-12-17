// Two Object attributes: PHEN_MP_ObjectScale (EditCodeShort, typeName NUMBER, default 1) and
// PHEN_MP_ObjectScaleSimple (Checkbox). The functions are globals made by the mod's CBA XEH
// preInit, not CfgFunctions; in Eden that preInit runs a few seconds after Eden opens and after
// each preview, and ends with ApplyAll3DEN (every object whose attribute is not 1 is scaled).
// Before it, ApplyScale and Rescale3DEN are undefined, so EEM's own scale function goes first.
// ApplyScale [object, scale] sets the scale in Eden and adds its own drag and attribute
// handlers; it does nothing at scale 1, so Rescale3DEN [object] also runs, which reads the
// attribute back and covers a return to 1.
class PHEN_MP_ObjectScaler {
    attributes[] = {{"Object", "PHEN_MP_ObjectScale"}, {"Object", "PHEN_MP_ObjectScaleSimple"}};
    rules[] = {{"Object", "PHEN_MP_ObjectScale", "number"}, {"Object", "PHEN_MP_ObjectScaleSimple", "bool"}};
    refresh[] = {
        {"Object", "PHEN_MP_ObjectScale", "EEM_addon_mp_object_scaler_fnc_scale", {"entity", "value"}},
        {"Object", "PHEN_MP_ObjectScale", "PHEN_MP_ObjectScaler_fnc_ApplyScale", {"entity", "value"}},
        {"Object", "PHEN_MP_ObjectScale", "PHEN_MP_ObjectScaler_fnc_Rescale3DEN", {"entity"}}
    };
};
