    // Bridge export for Deformer (GF_Deformer): the terrain edits as Deformer last saved them.
    //   call EEM_addon_deformer_fnc_export  ->  string ("" when there is nothing)
    // Deformer keeps them in the mission attribute GF_deformMission >> GF_deformString, "x" + str of
    // its compressed height map (an "Erase all" leaves "[]"), and rewrites it after 5 s without an
    // edit or when its toolbar closes. Called every few seconds: an empty answer is logged once.
    if (!is3DEN) exitWith {
        if (!(missionNamespace getVariable ["EEM_addonDeformerExpLog", false])) then { missionNamespace setVariable ["EEM_addonDeformerExpLog", true]; diag_log "[EEM] addon deformer export: not in Eden, nothing exported (logged once)"; };
        ""
    };
    private _v = "GF_deformMission" get3DENMissionAttribute "GF_deformString";
    if (isNil "_v") exitWith {
        if (!(missionNamespace getVariable ["EEM_addonDeformerExpLog", false])) then { missionNamespace setVariable ["EEM_addonDeformerExpLog", true]; diag_log "[EEM] addon deformer export: GF_deformString reads nil (no edit saved yet, or a Deformer version without it; logged once)"; };
        ""
    };
    if (!(_v isEqualType "")) exitWith {
        if (!(missionNamespace getVariable ["EEM_addonDeformerExpLog", false])) then { missionNamespace setVariable ["EEM_addonDeformerExpLog", true]; diag_log text format ["[EEM] addon deformer export: GF_deformString holds %1, not a string, nothing exported (logged once)", typeName _v]; };
        ""
    };
    _v
