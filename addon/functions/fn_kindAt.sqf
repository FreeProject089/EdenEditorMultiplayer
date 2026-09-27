// Category index -> create3DENEntity kind. The list lives in missionNamespace
// (set by preInit) so every scope resolves it without bare globals.
params ["_i"];
private _kinds = missionNamespace getVariable ["EEM_kindsList", ["Group", "Trigger", "Logic", "Waypoint", "Logic", "Marker", "Object"]];
if ((_i < 0) || {_i >= (count _kinds)}) exitWith { "Object" };
_kinds select _i
