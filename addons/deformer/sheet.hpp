// The terrain edits live in two mission attributes of the section GF_deformMission.
// GF_deformString is "x" followed by the compressed height map (hundreds of thousands of
// characters on a real edit, above the 20000 a mission attribute may carry), so it travels
// through the bridge (functions/ of this addon), never as a plain attribute. GF_deformObjects
// lists the hidden terrain objects as "id-id-". Deformer compiles both when it loads them, so the
// rules below only let numbers and separators through.
class GF_Deformer {
    attributes[] = {{"Mission", "GF_deformMission.GF_deformString"}, {"Mission", "GF_deformMission.GF_deformObjects"}};
    neverSend[] = {{"Mission", "GF_deformMission.GF_deformString"}};
    rules[] = {
        {"Mission", "GF_deformMission.GF_deformString", "numlist", "x"},
        {"Mission", "GF_deformMission.GF_deformObjects", "idlist"}
    };
    refresh[] = {{"Mission", "GF_deformMission.GF_deformObjects", "EEM_addon_deformer_fnc_objects", {"value"}}};
    bridgeExport = "EEM_addon_deformer_fnc_export";
    bridgeImport = "EEM_addon_deformer_fnc_import";
    bridgeMaxChars = 1000000;
    bridgeInterval = 5;
};
