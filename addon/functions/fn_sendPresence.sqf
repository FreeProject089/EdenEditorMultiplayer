    params ["_uuids", "_cam"];
    // The marker colour travels with every presence frame rather than in a
    // separate join message, so changing it takes effect immediately instead of
    // waiting for a rejoin. The server validates it against the palette.
    private _color = missionNamespace getVariable ["EEM_myColor", []];
    if !(_color isEqualType []) then { _color = [] };
    if ((count _color) != 3) then {
        // A mid-tone of the first hues: inside the generated 40-colour picker, so the
        // server accepts it without falling back. Only because a CfgFunction cannot
        // read tokens.picker without a lookup, and the default must exist before the
        _color = [0.263, 0.478, 0.133];
        missionNamespace setVariable ["EEM_myColor", _color];
    };
    private _msg = createHashMapFromArray [
        ["v", 1], ["kind", "presence.update"],
        ["selection", _uuids],
        ["camera", _cam],
        ["color", _color],
        ["editing", missionNamespace getVariable ["EEM_editingUuid", ""]]
    ];
    // Direct transport (the legacy EEM_outbox is dormant — nothing drains it).
    ["EEM", "send", [([_msg] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
