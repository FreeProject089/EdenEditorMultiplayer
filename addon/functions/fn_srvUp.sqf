    // Is the game really on a server right now?
    //   [] call EEM_fnc_srvUp  ->  bool
    // EEM_connected alone only says the extension thread started (AGENTS.md 4.21): the socket must
    // have been seen up and not down since. Everything that asks "connected?" before using the
    // server of the moment (join by code, join from the list, create) asks here.
    ((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true) && {(missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true} && {(missionNamespace getVariable ["EEM_wsUp", true]) isEqualTo true}
