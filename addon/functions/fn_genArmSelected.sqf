    // On a selection change, make sure the selected entities have a generic-attribute
    // baseline before the user edits them.
    //   call EEM_fnc_genArmSelected  ->  bool (true = a capture pass was armed)
    // fn_genCapture silently adopts an unread entity's attributes as baseline, so an edit
    // made before the first read would never be sent. Selecting comes before opening the
    // attribute dialog, so arming the normal capture pass here reads untouched values first.
    private _arm = false;
    if (missionNamespace getVariable ["EEM_joined", false]) then {
        private _gb = missionNamespace getVariable ["EEM_genBase", createHashMap];
        {
            private _u = [(get3DENEntityID _x)] call EEM_fnc_uuidOfEden;
            // An unregistered selected entity is new here (a paste selects what it pasted): arm too.
            if ((_u == "") || {!(_u in _gb)}) then { _arm = true; };
        } forEach (missionNamespace getVariable ["EEM_selectionCache", []]);
        if (_arm) then {
            missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
            if (missionNamespace getVariable ["EEM_debug", false]) then {
                diag_log "[EEM] genArmSelected: a selected entity has no attribute baseline yet, capture pass armed";
            };
        };
    };
    _arm
