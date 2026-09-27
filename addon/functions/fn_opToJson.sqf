    params ["_op"];
    // Minimal hand-rolled encoder: sufficient for M1 scalar/array payloads.
    // Full encoder (nested maps) ships with the extension reference client.
    format ['{"v":1,"kind":"op.submit","op":%1}', ([_op] call EEM_fnc_hashToJson)]
