// 3den Enhanced 8.8.4 (enh_main.pbo, config.bin Cfg3DEN): 138 Object, 21 Group and 4 Marker data
// attributes and 94 mission attributes outside Preferences (title rows not counted,
// tools/compat_check.cjs). They sync on their own (tier 1), as do its two custom connections
// (ENH_AttachObject, ENH_AttachMarker). Its Layer attribute ENH_DefaultLayer does not: EEM syncs a
// layer's path, not its attributes. 146 of them are code editors: the event handler fields (ENH_EventHandlers_*,
// ENH_MissionEventHandlers_*, ENH_MusicEventHandlers_*) and ENH_markerShowOnCondition are code
// editors, so they follow the session's "allow init code" switch.
// Three attributes compile parts of their value although neither their control nor their name says
// so; the "code" rule puts them under the same switch:
//   ENH_HoldAction (Object): conditions and four code strings for BIS_fnc_holdActionAdd;
//   Scenario.ENH_Airdrop: element 2, the drop condition, is compiled;
//   Scenario.ENH_SPR: element 4, the respawn code, goes through compileFinal.
// ENH_objectScaling (EditCodeShort, typeName NUMBER) is scaled in Eden only by a spawned
// "sleep 0.5" thread of its expression: the addon's own function sets it after a remote write.
// Multiplayer Object Scaler's PHEN_ENH_ScaleAttributeRemover deletes ENH_objectScaling when both
// mods are loaded; the entries for it are then logged as absent and ignored.
class ENH_3denEnhanced {
    rules[] = {
        {"Object", "ENH_HoldAction", "code"},
        {"Mission", "Scenario.ENH_Airdrop", "code"},
        {"Mission", "Scenario.ENH_SPR", "code"},
        {"Object", "ENH_objectScaling", "number"}
    };
    refresh[] = {{"Object", "ENH_objectScaling", "EEM_addon_3den_enhanced_fnc_scale", {"entity", "value"}}};
};
