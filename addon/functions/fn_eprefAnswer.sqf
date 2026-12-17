    // This player's answer to an editor preferences offer, and the way back.
    //   [what] call EEM_fnc_eprefAnswer  ->  true when it did what was asked
    //   "accept"   back up what the offer changes, then write it (fn_eprefWrite reads each back)
    //   "later"    not now: this exact offer is never asked again
    //   "never"    no offer from this player again (by name: a clientId changes with each session)
    //   "restore"  put back the newest backup, then drop it (the next restore goes one step further back)
    //   "mute"     turn every offer off, or on again (profile EEM_eprefOffersOff)
    // Backups live in profileNamespace EEM_eprefBackups, newest first, at most 5:
    // [[date, fromName, [[id, value], ...]], ...]. The profile survives a restart and an Eden preview
    // (AGENTS.md 4.26) and is saved at once, so a crash right after an accept still has the way back.
    params [["_what", "", [""]]];
    private _p = uiNamespace getVariable ["EEM_eprefPending", []];
    private _refused = profileNamespace getVariable ["EEM_eprefRefused", []];
    if (!(_refused isEqualType [])) then { _refused = []; };
    private _baks = profileNamespace getVariable ["EEM_eprefBackups", []];
    if (!(_baks isEqualType [])) then { _baks = []; };
    private _res = false;
    private _ok = [];
    private _bad = [];
    private _items = call EEM_fnc_eprefItems;
    private _label = { private _ix = _items findIf { (_x select 0) isEqualTo _this }; if (_ix < 0) exitWith { _this }; [((_items select _ix) select 3)] call EEM_fnc_tr };

    if (_what == "accept") then {
        if ((count _p) < 4) exitWith { diag_log "[EEM] eprefAnswer accept: nothing waiting"; };
        // The change list is worked out again now: a value changed here since the offer arrived is
        // backed up as it is now, and an item that already matches is not touched.
        private _rows = [call EEM_fnc_eprefRead, (_p select 2)] call EEM_fnc_eprefDiff;
        if ((count _rows) == 0) exitWith {
            uiNamespace setVariable ["EEM_eprefPending", []];
            diag_log text format ["[EEM] eprefAnswer accept from %1: nothing left to change here", (_p select 1)];
            [(["eprefs.nothingLeft"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            _res = true;
        };
        private _st = systemTime;
        // systemTime is [year, month, day, hour, minute, ...]: two digits each, the local clock.
        private _date = format ["%1-%2%3-%4%5 %6%7:%8%9", _st select 0, ["", "0"] select ((_st select 1) < 10), _st select 1, ["", "0"] select ((_st select 2) < 10), _st select 2, ["", "0"] select ((_st select 3) < 10), _st select 3, ["", "0"] select ((_st select 4) < 10), _st select 4];
        _baks = [[_date, (_p select 1), (_rows apply { [(_x select 0), (_x select 1)] })]] + _baks;
        profileNamespace setVariable ["EEM_eprefBackups", (_baks select [0, 5])];
        saveProfileNamespace;
        {
            if ([(_x select 0), (_x select 2)] call EEM_fnc_eprefWrite) then { _ok pushBack ((_x select 0) call _label); } else { _bad pushBack ((_x select 0) call _label); };
        } forEach _rows;
        uiNamespace setVariable ["EEM_eprefPending", []];
        diag_log text format ["[EEM] eprefAnswer accept from %1: %2 written, %3 refused by Eden %4", (_p select 1), count _ok, count _bad, _bad];
        if ((count _bad) == 0) then {
            [(["eprefs.applied", count _ok, (_p select 1)] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        } else {
            [(["eprefs.appliedPart", count _ok, (_bad joinString ", ")] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        };
        _res = (count _bad) == 0;
    };
    if (_what == "restore") then {
        if ((count _baks) == 0) exitWith {
            diag_log "[EEM] eprefAnswer restore: no backup kept";
            [(["eprefs.noBackup"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        };
        private _b = _baks select 0;
        {
            if ((_x isEqualType []) && {(count _x) == 2}) then {
                if ([(_x select 0), (_x select 1)] call EEM_fnc_eprefWrite) then { _ok pushBack ((_x select 0) call _label); } else { _bad pushBack ((_x select 0) call _label); };
            };
        } forEach (_b param [2, []]);
        // A backup is dropped only once all of it is back: after a refusal it stays, so another click
        // (after closing whatever held Eden, for example) can still finish the way back.
        if ((count _bad) == 0) then {
            _baks deleteAt 0;
            profileNamespace setVariable ["EEM_eprefBackups", _baks];
            saveProfileNamespace;
        };
        diag_log text format ["[EEM] eprefAnswer restore of %1 (%2): %3 put back, %4 refused %5", (_b param [0, "?"]), (_b param [1, "?"]), count _ok, count _bad, _bad];
        if ((count _bad) == 0) then {
            [(["eprefs.restored", count _ok, (_b param [0, "?"])] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        } else {
            [(["eprefs.restoredPart", count _ok, (_bad joinString ", ")] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        };
        _res = (count _bad) == 0;
    };
    if (_what in ["later", "never"]) then {
        if ((count _p) < 4) exitWith { diag_log text format ["[EEM] eprefAnswer %1: nothing waiting", _what]; };
        _refused pushBackUnique ([("o:" + (_p select 3)), ("n:" + (toLower (_p select 1)))] select (_what == "never"));
        profileNamespace setVariable ["EEM_eprefRefused", (_refused select [((count _refused) - 50) max 0, 50])];
        saveProfileNamespace;
        uiNamespace setVariable ["EEM_eprefPending", []];
        diag_log text format ["[EEM] eprefAnswer %1: offer from %2 set aside, not asked again", _what, (_p select 1)];
        [([["eprefs.later"] call EEM_fnc_tr, ["eprefs.never", (_p select 1)] call EEM_fnc_tr] select (_what == "never"))] call EEM_fnc_dockNote;
        _res = true;
    };
    if (_what == "mute") then {
        private _off = !((profileNamespace getVariable ["EEM_eprefOffersOff", false]) isEqualTo true);
        profileNamespace setVariable ["EEM_eprefOffersOff", _off];
        saveProfileNamespace;
        if (_off) then { uiNamespace setVariable ["EEM_eprefPending", []]; };
        diag_log text format ["[EEM] eprefAnswer mute: offers %1", (["on", "off"] select _off)];
        _res = true;
    };
    if (!(_what in ["accept", "restore", "later", "never", "mute"])) then { diag_log text format ["[EEM] eprefAnswer: unknown answer %1", _what]; };
    [] call EEM_fnc_dockRefresh;
    _res
