    // Mission files (0.4.8): the per-user switch (profile, default ON). Off: nothing of this
    // PC's mission folder is sent and nothing is written into it; the session keeps syncing for
    // everybody else.
    //
    //   [] call EEM_fnc_mfileToggle  ->  bool (the new state)
    private _on = true;
    private _t = "";
    _on = !((profileNamespace getVariable ["EEM_mfEnabled", true]) isEqualTo true);
    profileNamespace setVariable ["EEM_mfEnabled", _on];
    saveProfileNamespace;
    [] call EEM_fnc_mfileBind;
    _t = ["mfile.toggle.off"] call EEM_fnc_tr;
    if (_on) then { _t = ["mfile.toggle.on"] call EEM_fnc_tr; };
    [_t] call EEM_fnc_dockNote;
    diag_log text format ["[EEM] mfileToggle: mission file sync %1", _on];
    _on
