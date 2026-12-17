    // Loadout watch, twice a second while joined: arms the capture when a selected soldier's
    // inventory changed. The BIS Arsenal (buttonOK), the ACE Arsenal on close and the
    // 3den Enhanced loadout tools all end in setUnitLoadout + save3DENInventory and never call
    // collect3DENHistory, so no OnHistoryChange arrives and the edit waited for the next
    // unrelated capture (reported with 3den Enhanced loaded). Only the selection is watched,
    // capped at 8 soldiers: the arsenals edit the selected unit.
    //   call EEM_fnc_loadoutWatch  ->  number of soldiers whose loadout changed
    if (!((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)) exitWith { 0 };
    if ((diag_tickTime - (missionNamespace getVariable ["EEM_loadoutWatchAt", -10])) < 0.5) exitWith { 0 };
    missionNamespace setVariable ["EEM_loadoutWatchAt", diag_tickTime];
    private _sigs = missionNamespace getVariable ["EEM_loadoutSig", nil];
    if (isNil "_sigs") then { _sigs = createHashMap; missionNamespace setVariable ["EEM_loadoutSig", _sigs]; };
    private _sel = get3DENSelected "object";
    if (isNil "_sel") then { _sel = []; };
    private _men = (_sel select { (!isNull _x) && {_x isKindOf "CAManBase"} }) select [0, 8];
    private _changed = 0;
    private _seen = createHashMap;
    {
        private _id = get3DENEntityID _x;
        private _h = hashValue (str (getUnitLoadout _x));
        _seen set [_id, true];
        private _was = _sigs getOrDefault [_id, ""];
        _sigs set [_id, _h];
        if ((_was isNotEqualTo "") && {!(_was isEqualTo _h)}) then { _changed = _changed + 1; };
    } forEach _men;
    // Forget soldiers no longer selected: a loadout changed while unselected was not made in an arsenal.
    { if (!(_x in _seen)) then { _sigs deleteAt _x; }; } forEach (keys _sigs);
    if ((_changed > 0) && {(missionNamespace getVariable ["EEM_captureTimer", -1]) < 0}) then {
        missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
        missionNamespace setVariable ["EEM_loadoutWatchArms", (missionNamespace getVariable ["EEM_loadoutWatchArms", 0]) + 1];
        diag_log text format ["[EEM] loadoutWatch: loadout of %1 selected soldier(s) changed with no capture armed, capture armed", _changed];
    };
    _changed
