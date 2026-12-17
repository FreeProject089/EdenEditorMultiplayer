    // Switch one compatibility sheet on or off on this PC.
    //   [id, enabled] call EEM_fnc_compatAddonSet  ->  bool (the switch changed)
    // id: the sheet's id ("mp_object_scaler" for an official addon, the class name in lower case
    // for another sheet), as EEM_fnc_compatList gives it. Stored in profileNamespace
    // "EEM_compatOff" (the ids switched off), so it survives a restart. The sheets are read again
    // at once and the mod list rebuilt. A switched-off sheet makes the mod fall back to the next
    // sheet, or to automatic sync.
    params [["_id", "", [""]], ["_on", true, [true]]];
    private _lid = toLower _id;
    private _bad = ((count _lid) == 0) || {(count _lid) > 64} || {({!((_x >= 48 && {_x <= 57}) || {(_x >= 97 && {_x <= 122})} || {_x == 95})} count (toArray _lid)) > 0};
    if (_bad) exitWith { diag_log text format ["[EEM] compatAddonSet REFUSED: '%1' is not a sheet id", _id]; false };
    private _off = profileNamespace getVariable ["EEM_compatOff", []];
    if (!(_off isEqualType [])) then { _off = []; };
    _off = (_off select { _x isEqualType "" }) apply { toLower _x };
    private _was = !(_lid in _off);
    if (_was isEqualTo _on) exitWith { diag_log text format ["[EEM] compatAddonSet: %1 already %2", _lid, ["off", "on"] select _on]; false };
    if (_on) then { _off = _off - [_lid]; } else { _off pushBackUnique _lid; };
    profileNamespace setVariable ["EEM_compatOff", _off];
    saveProfileNamespace;
    [true] call EEM_fnc_compatScan;
    call EEM_fnc_compatList;
    diag_log text format ["[EEM] compatAddonSet: %1 switched %2 (off now: %3)", _lid, ["off", "on"] select _on, _off];
    true
