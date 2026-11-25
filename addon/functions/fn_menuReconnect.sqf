    // Drop and reopen the server connection, then refresh the dock.
    [] call EEM_fnc_menuDisconnect;
    [] call EEM_fnc_menuConnect;
    [] call EEM_fnc_dockRefresh;
