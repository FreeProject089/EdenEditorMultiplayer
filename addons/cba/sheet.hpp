// CBA_A3 3.20.0 (PBOs checked against tag v3.20.0 of github.com/CBATeam/CBA_A3: same sources).
// Mission settings (Addon Options > Mission) live in the Scenario attribute cba_settings_hash, a
// CBA hash ["#CBA_HASH#", [setting, ...], [[value, priority], ...], nil] written by
// cba_settings_fnc_set with set3DENMissionAttributes. Its nil fourth element is not plain data,
// so EEM's own mission attribute sync never sent it: the keyed bridge sends one key per setting
// instead (two members changing different settings both win), and the hash itself and the
// "file exists" flag, which CBA computes on each PC when it saves, never travel as attributes.
// CBA's modules (Attack, Defend, Patrol) run their position and timeout arguments through
// call compile (fnc_getPosFromString, BIS_fnc_parseNumber): code.
class CBA_A3 {
    neverSend[] = {
        {"Mission", "Scenario.cba_settings_hash"},
        {"Mission", "Scenario.cba_settings_hasSettingsFile"}
    };
    rules[] = {
        {"Logic", "CBA_ModuleAttack_attackPosition", "code"},
        {"Logic", "CBA_ModuleDefend_defendPosition", "code"},
        {"Logic", "CBA_ModulePatrol_patrolPosition", "code"},
        {"Logic", "CBA_ModulePatrol_timeout", "code"},
        {"Logic", "CBA_ModulePatrol_executableCode", "code"}
    };
    bridgeExport = "EEM_addon_cba_fnc_export";
    bridgeImport = "EEM_addon_cba_fnc_import";
    bridgeKeyed = 1;
    bridgeInterval = 2;
};
