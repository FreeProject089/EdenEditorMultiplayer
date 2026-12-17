    // Adopt the live connections and mission attributes as already accounted for
    // (called wherever EEM_baseline is rebuilt from the live mission).
    //   call EEM_fnc_connRebase
    missionNamespace setVariable ["EEM_connBaseline", call EEM_fnc_connKeys];
    missionNamespace setVariable ["EEM_connReady", true];
    missionNamespace setVariable ["EEM_missionBaseline", call EEM_fnc_missionAttrSnap];
    missionNamespace setVariable ["EEM_missionReady", true];
