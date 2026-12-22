    // Is EEM itself taking this Eden to another session right now?
    //   [] call EEM_fnc_switching  ->  bool
    // True from the moment fn_edenLeave leaves (EEM_switchAt) until the order is carried out
    // (EEM_intentPending) or init3DEN ran for it, three minutes at most: a switch that died must not
    // make a later preview forget its session.
    private _at = uiNamespace getVariable ["EEM_switchAt", -1000];
    if (!(_at isEqualType 0)) then { _at = -1000; };
    ((uiNamespace getVariable ["EEM_intentPending", false]) isEqualTo true) && {_at >= 0} && {(diag_tickTime - _at) < 180}
