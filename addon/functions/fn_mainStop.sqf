    // The main-menu screen closed: drop the listen connection mainStart opened. Nobody polls it
    // any more, and Eden opens its own connection from init3DEN.
    //   [] call EEM_fnc_mainStop  ->  true when a connection was closed
    if (is3DEN) exitWith { false };
    if (!(missionNamespace getVariable ["EEM_connected", false])) exitWith { diag_log "[EEM] mainStop: no listen connection to close"; false };
    "EEM" callExtension ["disconnect", []];
    missionNamespace setVariable ["EEM_connected", false];
    missionNamespace setVariable ["EEM_listening", false];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_wsConfirmed", false];
    missionNamespace setVariable ["EEM_sessionId", ""];
    diag_log "[EEM] mainStop: listen connection closed with the window";
    true
