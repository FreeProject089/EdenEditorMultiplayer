    // The name others see for this client: the chosen display name, else the profile name.
    // Kept in one place so join, presence and session requests always agree.
    private _n = missionNamespace getVariable ["EEM_displayName", ""];
    if !(_n isEqualType "") then { _n = ""; };
    if (_n == "") then { _n = profileName; };
    _n
