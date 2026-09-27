// Autotest placement: map-relative position (center + i*15m).
// The autotest must run on ANY terrain (users hop maps constantly) —
// hardcoded Altis coordinates fail silently off-map (ENGINE-OBSERVED:
// create3DENEntity returns objNull with no error outside the terrain).
params ["_i"];
private _ws = worldSize;
if (!(_ws isEqualType 0) || {_ws <= 0}) then { _ws = 30000; };
private _c = _ws / 2;
[_c + (_i * 15), _c, 0]
