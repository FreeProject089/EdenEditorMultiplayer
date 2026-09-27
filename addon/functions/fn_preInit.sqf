// EEM preInit (auto-run at game start): missionNamespace defaults.
// Functions themselves are engine-managed CfgFunctions (globally resolvable
// from every scope — scheduled spawns, display EHs, menu actions).
if (isNil "EEM_uuidToEden") then { missionNamespace setVariable ["EEM_uuidToEden", createHashMap]; };
if (isNil "EEM_edenToUuid") then { missionNamespace setVariable ["EEM_edenToUuid", createHashMap]; };
if (isNil "EEM_lang") then {
    // Default to the language Arma is running in, so a French install gets
    // French without anyone opening a setting.
    //
    // `language` does NOT return a bare ISO code. Measured 2026-09-27 on a
    // French install: it returns "French", not "FR" and not "fr-FR". A first
    // attempt split on "-" and looked for a "fr" prefix, which therefore never
    // matched, and the whole dialog rendered in English inside a French game
    // with no error anywhere. Two chars of that string are the language, so the
    // first two are the test, lowercased, and anything unrecognised falls back
    // to English rather than to a key name.
    private _l = language;
    if !(_l isEqualType "") then { _l = "" };
    private _low = toLower _l;
    private _lang = "en";
    if ((_low find "fr") == 0) then { _lang = "fr" };
    missionNamespace setVariable ["EEM_lang", _lang];
    diag_log text format ["[EEM] preInit: language=%1 -> EEM_lang=%2", _l, _lang];
};
if (isNil "EEM_lastApplied") then { missionNamespace setVariable ["EEM_lastApplied", 0]; };
if (isNil "EEM_clientId") then { missionNamespace setVariable ["EEM_clientId", ""]; };
if (isNil "EEM_applyDepth") then { missionNamespace setVariable ["EEM_applyDepth", 0]; };
if (isNil "EEM_captureSuspendUntil") then { missionNamespace setVariable ["EEM_captureSuspendUntil", 0]; };
if (isNil "EEM_seenOpIds") then { missionNamespace setVariable ["EEM_seenOpIds", []]; };
if (isNil "EEM_captureTimer") then { missionNamespace setVariable ["EEM_captureTimer", -1]; };
if (isNil "EEM_baseline") then { missionNamespace setVariable ["EEM_baseline", createHashMap]; };
if (isNil "EEM_debounceSec") then { missionNamespace setVariable ["EEM_debounceSec", 0.25]; };
if (isNil "EEM_maxOpsPerWindow") then { missionNamespace setVariable ["EEM_maxOpsPerWindow", 200]; };
if (isNil "EEM_outbox") then { missionNamespace setVariable ["EEM_outbox", []]; };
if (isNil "EEM_connected") then { missionNamespace setVariable ["EEM_connected", false]; };
if (isNil "EEM_inbox") then { missionNamespace setVariable ["EEM_inbox", []]; };
if (isNil "EEM_running") then { missionNamespace setVariable ["EEM_running", true]; };
if (isNil "EEM_kindsList") then { missionNamespace setVariable ["EEM_kindsList", ["Group", "Trigger", "Logic", "Waypoint", "Logic", "Marker", "Object"]]; };
diag_log "[EEM] preInit: defaults ready";
true
