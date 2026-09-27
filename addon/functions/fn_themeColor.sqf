// GENERATED FILE - do not edit.
// Source: theme/tokens.json   Regenerate: node tools/gen_theme.cjs
//
// SQF cannot read CSS, so the Eden dialog needs its own copy of the palette.
// This file IS that copy. tools/theme.test.mjs fails if it drifts from the
// tokens, which is the only reason the two cannot diverge silently.
//
// Usage:
//     private _accent = call EEM_fnc_themeColor;                      // default
//     private _warn   = (call EEM_fnc_themeColor) getOrDefault ["status.warn", [1,1,1,1]];
//     private _fade   = (call EEM_fnc_themeColor) getOrDefault ["accent.base", [1,1,1,1]];
//     _fade set [3, 0.4];                                           // translucent

params ["_name"];
if !(_name isEqualType "") then { _name = "" };
private _t = createHashMapFromArray [
    ["accent.base", [0.639, 0.749, 0.208, 1]],
    ["accent.strong", [0.765, 0.878, 0.29, 1]],
    ["accent.dim", [0.427, 0.502, 0.137, 1]],
    ["accent.ink", [0.051, 0.063, 0.02, 1]],
    ["surface.bg0", [0.031, 0.035, 0.039, 1]],
    ["surface.bg1", [0.063, 0.075, 0.082, 1]],
    ["surface.bg2", [0.09, 0.106, 0.118, 1]],
    ["surface.bg3", [0.129, 0.153, 0.169, 1]],
    ["surface.line", [0.173, 0.2, 0.22, 1]],
    ["surface.scrim", [0.365, 0.4, 0.42, 1]],
    ["text.fg0", [0.949, 0.957, 0.961, 1]],
    ["text.fg1", [0.761, 0.788, 0.804, 1]],
    ["text.fg2", [0.545, 0.584, 0.608, 1]],
    ["text.fg3", [0.365, 0.4, 0.42, 1]],
    ["status.ok", [0.435, 0.749, 0.29, 1]],
    ["status.warn", [0.878, 0.659, 0.227, 1]],
    ["status.error", [0.851, 0.38, 0.306, 1]],
    ["status.info", [0.29, 0.62, 0.788, 1]],
    ["state.offline", [0.365, 0.4, 0.42, 1]],
    ["state.online", [0.639, 0.749, 0.208, 1]],
    ["peerColors.0", [0.91, 0.773, 0.278, 1]],
    ["peerColors.1", [0.29, 0.639, 0.878, 1]],
    ["peerColors.2", [0.878, 0.416, 0.29, 1]],
    ["peerColors.3", [0.494, 0.851, 0.341, 1]],
    ["peerColors.4", [0.753, 0.478, 0.878, 1]],
    ["peerColors.5", [0.29, 0.878, 0.753, 1]],
    ["peerColors.6", [0.878, 0.373, 0.659, 1]],
    ["peerColors.7", [0.627, 0.627, 0.29, 1]]
];
if (_name != "") exitWith { _t getOrDefault [_name, [1, 1, 1, 1]] };
_t
