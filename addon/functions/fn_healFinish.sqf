    // Desync heal, last entity step: delete what the server does not have, report, then hand over
    // to the link step (fn_healLinks).
    //   call EEM_fnc_healFinish  ->  true
    // healOnDigests already kept entities with a pending own op out of the list.
    // Deletes go through applySingle, so history and identity maps stay coherent.
    private _st = missionNamespace getVariable ["EEM_heal", createHashMap];
    private _extra = _st getOrDefault ["extra", []];
    private _total = _st getOrDefault ["repaired", 0];
    private _op = createHashMap;
    private _txt = "";
    // Deleting local-only entities (a joiner's own scene, typically) is the one heal step that
    // loses work: a local backup is stored first.
    if ((count _extra) > 0) then { ["heal"] call EEM_fnc_backupNow; };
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
    // Quiet status: the automatic heal (fn_syncWatch) only speaks when it repaired something.
    if (is3DEN && {_total > 0}) then {
        _txt = ["msg.healDone", _total] call EEM_fnc_tr;
        [_txt, 0] call EEM_fnc_menuSay;
    };
    // Then the links, last: a link needs both its ends, and the repairs above may have brought
    // them. fn_healLinks logs why it does or does not walk them.
    ["start"] call EEM_fnc_healLinks;
    true
