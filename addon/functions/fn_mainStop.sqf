    // The window closed outside Eden: drop the listen connection that mainStart
    // opened. Nobody polls it any more, so leaving it up would only fill the
    // extension inbox. Eden opens its own connection from init3DEN.
    if (is3DEN) exitWith {};
    if (!(missionNamespace getVariable ["EEM_connected", false])) exitWith {};
    "EEM" callExtension ["disconnect", []];
    missionNamespace setVariable ["EEM_connected", false];
    missionNamespace setVariable ["EEM_listening", false];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_sessionId", ""];
    diag_log "[EEM] mainStop: listen connection closed with the window";
    true
