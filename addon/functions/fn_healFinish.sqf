    // Desync auto-heal, last step: delete what the server does not have, then report.
    //
    //   call EEM_fnc_healFinish
    //
    // Local-only entities were filtered in healOnDigests (an entity this client has
    // an own op on is never deleted). Deleting goes through applySingle too, so the
    // history, baseline and identity maps are all kept coherent and nothing echoes.
    // The RPT line to look for is:   [EEM] heal: N entities repaired
    private _st = missionNamespace getVariable ["EEM_heal", createHashMap];
    private _extra = _st getOrDefault ["extra", []];
    private _total = _st getOrDefault ["repaired", 0];
    private _op = createHashMap;
    private _txt = "";
    {
        _op = createHashMap;
        _op set ["type", "entity.delete"];
        _op set ["entityId", _x];
        _op set ["payload", createHashMap];
        diag_log text format ["[EEM] heal: delete extra %1", _x];
        [_op] call EEM_fnc_applySingle;
        _total = _total + 1;
    } forEach _extra;
    _st set ["extra", []];
    _st set ["busy", false];
    _st set ["repaired", _total];
    diag_log text format ["[EEM] heal: %1 entities repaired", _total];
    if (is3DEN) then {
        if (_total > 0) then {
            _txt = ["msg.healDone", _total] call EEM_fnc_tr;
        } else {
            _txt = ["msg.healNone"] call EEM_fnc_tr;
        };
        [_txt, 0] call EEM_fnc_menuSay;
    };
    true
