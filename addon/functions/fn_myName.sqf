    // The name other people see for this client: the panel-chosen display name,
    // falling back to the Arma profile name. ONE place, so a join, a presence
    // frame and a session request can never disagree about who this is.
    private _n = missionNamespace getVariable ["EEM_displayName", ""];
    if !(_n isEqualType "") then { _n = ""; };
    if (_n == "") then { _n = profileName; };
    _n
