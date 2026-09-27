// EEM preInit (auto-run at game start): missionNamespace defaults.
// Functions themselves are engine-managed CfgFunctions (globally resolvable
// from every scope — scheduled spawns, display EHs, menu actions).
if (isNil "EEM_uuidToEden") then { missionNamespace setVariable ["EEM_uuidToEden", createHashMap]; };
if (isNil "EEM_edenToUuid") then { missionNamespace setVariable ["EEM_edenToUuid", createHashMap]; };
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
