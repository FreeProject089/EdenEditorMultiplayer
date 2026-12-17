// Category index -> create3DENEntity kind.
//   [index] call EEM_fnc_kindAt  ->  "Object" | "Group" | ... ("Object" when out of range)
// The list lives in missionNamespace (set by preInit) so every scope resolves it without
// bare globals.
params ["_i"];
private _kinds = missionNamespace getVariable ["EEM_kindsList", ["Object", "Group", "Trigger", "Logic", "Waypoint", "Marker", "Layer"]];
if ((_i < 0) || {_i >= (count _kinds)}) exitWith { "Object" };
_kinds select _i
