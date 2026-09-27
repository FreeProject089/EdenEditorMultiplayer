    params ["_uuids", "_cam"];
    // The marker colour travels with every presence frame rather than in a
    // separate join message, so changing it takes effect immediately instead of
    // waiting for a rejoin. The server validates it against the palette.
    private _color = missionNamespace getVariable ["EEM_myColor", []];
    if !(_color isEqualType []) then { _color = [] };
    if ((count _color) != 3) then {
        // Index 0 of theme/tokens.json peerColors. Hardcoded here only because a
        // CfgFunction cannot read the generated map without a lookup, and the
        // default has to exist before the dialog has ever been opened.
        _color = [0.91, 0.773, 0.278];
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
