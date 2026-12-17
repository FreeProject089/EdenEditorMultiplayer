    // The Keyboard shortcuts card of Settings: its rows, and the wait for new keys after a click.
    //   ["paint"] call EEM_fnc_keysDock                          -> true (fn_dockRefresh: rows and card state)
    //   ["capture", id] call EEM_fnc_keysDock                    -> true (a row was clicked: wait for its keys)
    //   ["key", id, dik, code, anyModifier] call EEM_fnc_keysDock -> true (fn_keyDown while waiting: the key is EEM's)
    //   ["cancel"] call EEM_fnc_keysDock                         -> true (stop waiting, nothing changed)
    //   ["reset"] call EEM_fnc_keysDock                          -> true (every shortcut on its default)
    //   ["hook"] call EEM_fnc_keysDock                           -> true when display 313 has the key handlers
    //        Once per display, marked on the display itself: a display 313 rebuilt by a preview while
    //        the runtime lived on (fn_previewResume "live") gets them again from the next refresh.
    // While waiting: Esc cancels, Backspace or Delete clears the action's key, a modifier alone
    // waits for its key, anything else is offered to fn_keys "set". A refused combination keeps the
    // wait open, so the person can press another one. uiNamespace "EEM_keysCapture" = [id, since].
    params [["_mode", "", [""]], ["_id", "", [""]], ["_dik", 0, [0]], ["_code", 0, [0]], ["_anyMod", false, [false]]];
    private _defs = ["defs"] call EEM_fnc_keys;
    // [id] call _name -> the action's name in EEM_lang (one expression: AGENTS.md 4.7, 4.15).
    private _name = { [((((_defs select { (_x select 0) isEqualTo (_this select 0) }) + [["", 0, "keys.none", ""]]) select 0) select 2)] call EEM_fnc_tr };
    private _cap = uiNamespace getVariable ["EEM_keysCapture", []];
    if (!(_cap isEqualType [])) then { _cap = []; };
    private _c = controlNull;
    private _t = "";
    private _k = 0;
    private _v = [];
    private _n = 0;

    if (_mode == "hook") exitWith {
        _c = findDisplay 313;
        if ((!isNull _c) && {!((_c getVariable ["EEM_keysHooked", false]) isEqualTo true)}) then {
            _c setVariable ["EEM_keysHooked", true];
            // A second live copy of the handler in the same frame answers what the first one
            // answered, so a key EEM took stays away from Eden (fn_ehOnce, AGENTS.md 4.26).
            _c displayAddEventHandler ["KeyDown", { if ([format ["EEM_f_keyDown%1", _this select 1]] call EEM_fnc_ehOnce) then { uiNamespace setVariable ["EEM_keysTook", (_this call EEM_fnc_keyDown) isEqualTo true]; uiNamespace getVariable ["EEM_keysTook", false] } else { uiNamespace getVariable ["EEM_keysTook", false] } }];
            _c displayAddEventHandler ["KeyUp", { ["up"] call EEM_fnc_keyDown }];
            diag_log "[EEM] keysDock: shortcut handlers installed on display 313";
        };
        (!isNull _c) && {(_c getVariable ["EEM_keysHooked", false]) isEqualTo true}
    };

    if (_mode == "paint") exitWith {
        ["hook"] call EEM_fnc_keysDock;
        if (((count _cap) == 2) && {(diag_tickTime - (_cap select 1)) > 30}) then {
            ["cancel"] call EEM_fnc_keysDock;
            _cap = [];
        };
        for "_i" from 0 to ((count _defs) - 1) do {
            _c = [314249 + _i] call EEM_fnc_dockCtrl;
            if (!isNull _c) then {
                _k = ["get", ((_defs select _i) select 0)] call EEM_fnc_keys;
                _t = ["text", _k] call EEM_fnc_keys;
                if (((count _cap) == 2) && {(_cap select 0) isEqualTo ((_defs select _i) select 0)}) then { _t = ["keys.press"] call EEM_fnc_tr; };
                [_c, (["keys.row", [((_defs select _i) select 2)] call EEM_fnc_tr, _t] call EEM_fnc_tr)] call EEM_fnc_dockFit;
                if (!(_k isEqualTo ((_defs select _i) select 1))) then { _n = _n + 1; };
            };
        };
        _t = ["keys.state.default"] call EEM_fnc_tr;
        if (_n > 0) then { _t = ["keys.state.changed", _n] call EEM_fnc_tr; };
        if ((count _cap) == 2) then { _t = ["keys.state.capture", [_cap select 0] call _name] call EEM_fnc_tr; };
        _c = [314259] call EEM_fnc_dockCtrl;
        if (!isNull _c) then { [_c, _t] call EEM_fnc_dockFit; };
        true
    };

    if (_mode == "capture") exitWith {
        if ((_defs findIf { (_x select 0) isEqualTo _id }) < 0) then {
            diag_log text format ["[EEM] keysDock: capture refused, no shortcut %1", _id];
        } else {
            uiNamespace setVariable ["EEM_keysCapture", [_id, diag_tickTime]];
            uiNamespace setVariable ["EEM_keysHeld", []];
            diag_log text format ["[EEM] keysDock: waiting for the keys of %1", _id];
            [(["keys.note.capture", [_id] call _name] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            [] call EEM_fnc_dockRefresh;
        };
        true
    };

    if (_mode == "cancel") exitWith {
        uiNamespace setVariable ["EEM_keysCapture", []];
        diag_log "[EEM] keysDock: wait for keys cancelled, nothing changed";
        [(["keys.note.cancel"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        [] call EEM_fnc_dockRefresh;
        true
    };

    if (_mode == "reset") exitWith {
        uiNamespace setVariable ["EEM_keysCapture", []];
        ["reset"] call EEM_fnc_keys;
        [(["keys.note.reset"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        [] call EEM_fnc_dockRefresh;
        true
    };

    if (_mode == "key") exitWith {
        // A modifier alone changes nothing: the key that comes with it is next.
        if (!(_dik in [29, 157, 42, 54, 56, 184, 219, 220, 221])) then {
            if ((_dik == 1) && {!_anyMod}) then {
                ["cancel"] call EEM_fnc_keysDock;
            } else {
                if ((_dik in [14, 211]) && {!_anyMod}) then { _code = -1; };
                _v = ["set", _id, _code] call EEM_fnc_keys;
                _t = _v select 0;
                if (_t in ["ok", "eden"]) then { uiNamespace setVariable ["EEM_keysCapture", []]; };
                if ((_t == "ok") && {_code == -1}) then { [(["keys.note.cleared", [_id] call _name] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
                if ((_t == "ok") && {_code != -1}) then { [(["keys.note.set", [_id] call _name, ["text", _code] call EEM_fnc_keys] call EEM_fnc_tr)] call EEM_fnc_dockNote; };
                if (_t == "eden") then { [(["keys.note.edenWarn", [_id] call _name, ["text", _code] call EEM_fnc_keys, _v select 1] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
                if (_t == "reserved") then { [(["keys.note.reserved", ["text", _code] call EEM_fnc_keys] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
                if (_t == "conflict") then { [(["keys.note.conflict", ["text", _code] call EEM_fnc_keys, [_v select 1] call _name] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
                if (_t == "needMod") then { [(["keys.note.needMod"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
                if (_t in ["invalid", "unknown"]) then {
                    uiNamespace setVariable ["EEM_keysCapture", []];
                    [(["keys.note.cancel"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
                };
                [] call EEM_fnc_dockRefresh;
            };
        };
        true
    };

    diag_log text format ["[EEM] keysDock: unknown mode %1", _mode];
    false
