    // A selection change: make sure the selected entities have a generic-attribute baseline
    // BEFORE the user edits them.
    //
    //   call EEM_fnc_genArmSelected  ->  bool (true = a capture pass was armed)
    //
    // fn_genCapture adopts the attributes of an entity it has never read as its baseline,
    // silently (an existing mission must not be flooded onto the server). The flaw: an entity
    // that is selected and edited before its first read had its FIRST edit adopted as baseline
    // too, so that edit never reached the others (a freshly joined mission, a loaded mission,
    // an entity pasted by a peer). The user must select an entity before opening its attribute
    // dialog, so arming one pass at selection time reads the untouched values first. The pass is
    // the ordinary captureTick one, so it keeps its adaptive debounce and its guards.
    private _arm = false;
    if (missionNamespace getVariable ["EEM_joined", false]) then {
        private _gb = missionNamespace getVariable ["EEM_genBase", createHashMap];
        {
            private _u = [(get3DENEntityID _x)] call EEM_fnc_uuidOfEden;
            if ((_u != "") && {!(_u in _gb)}) then { _arm = true; };
        } forEach (missionNamespace getVariable ["EEM_selectionCache", []]);
        if (_arm) then {
            missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
            if (missionNamespace getVariable ["EEM_debug", false]) then {
                diag_log "[EEM] genArmSelected: a selected entity has no attribute baseline yet, capture pass armed";
            };
        };
    };
    _arm
