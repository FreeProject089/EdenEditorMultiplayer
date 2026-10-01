    params ["_uuid", "_edenId"];
    // ENGINE-VERIFIED 2026-09-27: the 2-arg getVariable returns the DEFAULT
    // (a throwaway HashMap here) when the variable is unset, so a writer MUST
    // write the map back — otherwise every registration lands in a map that is
    // immediately discarded, and edenOfUuid then reports
    // "not registered (map size 0)" (AT6a/AT6c).
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _e2u = missionNamespace getVariable ["EEM_edenToUuid", createHashMap];
    missionNamespace setVariable ["EEM_uuidToEden", _u2e];
    missionNamespace setVariable ["EEM_edenToUuid", _e2u];
    if (missionNamespace getVariable ["EEM_debug", false]) then {
        diag_log text format ["[EEM] register uuid=%1 edenId=%2 idType=%3", _uuid, _edenId, typeName _edenId];
    };
    _u2e set [_uuid, _edenId];
    _e2u set [str _edenId, _uuid];
