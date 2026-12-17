    // Whether a layer id was removed by a restore in the last 3 s (fn_restoreSnapshot).
    // remove3DENLayer takes effect later in the frame; until then the layer still answers by
    // name, and anything put into it is deleted with it.
    //   [layerId] call EEM_fnc_layerGone  ->  bool
    params [["_id", -1]];
    if (!(_id isEqualType 0)) exitWith { false };
    private _gone = uiNamespace getVariable ["EEM_layersGone", createHashMap];
    if ((count _gone) == 0) exitWith { false };
    private _t = _gone getOrDefault [_id, -1000];
    ((diag_tickTime - _t) < 3)
