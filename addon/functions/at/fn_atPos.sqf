// Autotest placement relative to the map centre (centre + i*15 m), so the tests
// run on any terrain: create3DENEntity returns objNull without an error off-map.
//   [i] call EEM_fnc_atPos -> [x, y, 0]
params ["_i"];
private _ws = worldSize;
if (!(_ws isEqualType 0) || {_ws <= 0}) then { _ws = 30000; };
private _c = _ws / 2;
[_c + (_i * 15), _c, 0]
