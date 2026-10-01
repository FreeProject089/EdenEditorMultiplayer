    // Paint the connection LED and the status word in the header.
    //
    // Two bugs are gone from this file. It exited early on `if (!isNull _led)
    // exitWith {...}`, so the status word below it was never set and the header
    // read OFFLINE for ever (exitWith inside an if leaves the whole function, the
    // trap already recorded in fn_menuTab's history). And nothing called it on
    // open, so even the LED showed the config default. fn_menuOnLoad calls it now.
    //
    // The display is optional: with none given it is looked up, which works
    // everywhere except inside onLoad, where the caller passes it.
    params [["_d", displayNull, [displayNull]]];
    if (isNull _d) then { _d = findDisplay 313831; };
    if (isNull _d) exitWith {
        diag_log "[EEM] menuRefresh: dialog not found, status not updated";
    };
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if (!(_on isEqualType false)) then { _on = false; };
    private _listening = missionNamespace getVariable ["EEM_listening", false];
    if (!(_listening isEqualType false)) then { _listening = false; };

    private _led = _d displayCtrl 13;
    private _word = _d displayCtrl 14;
    private _label = ["panel.state.offline"] call EEM_fnc_tr;
    if (_on) then { _label = ["panel.state.online"] call EEM_fnc_tr; };
    if (_on && _listening) then { _label = ["panel.state.listening"] call EEM_fnc_tr; };
    _label = toUpper _label;

    if (!isNull _led) then {
        if (_on) then {
            _led ctrlSetBackgroundColor [0.639, 0.749, 0.208, 1];
        } else {
            _led ctrlSetBackgroundColor [0.427, 0.424, 0.306, 1];
        };
    };
    if (!isNull _word) then {
        _word ctrlSetText _label;
        if (_on) then {
            _word ctrlSetTextColor [0.639, 0.749, 0.208, 1];
        } else {
            _word ctrlSetTextColor [0.545, 0.584, 0.612, 1];
        };
    };
    diag_log text format ["[EEM] menuRefresh: connected=%1 listening=%2 -> %3", _on, _listening, _label];
