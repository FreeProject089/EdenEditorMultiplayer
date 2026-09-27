    diag_log "[EEM] history trimmed server-side — requesting fresh snapshot";
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "snapshot.request"]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
