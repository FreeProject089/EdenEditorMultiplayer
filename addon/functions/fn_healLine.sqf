    // One entity's canonical digest line, exactly as EEM_fnc_stateDigest and the server's
    // entityLine build it (attrs = name, description).
    //   [uuid] call EEM_fnc_healLine   ->  "uuid|kind|class|pos|rot|attrs"  or ""
    // "" means no baseline record: the caller treats it as absent. stateDigest keeps its
    // own copy of this logic on purpose; keep the two in step.
    params ["_uuid"];
    private _dc = [_uuid] call EEM_fnc_dumpOfUuid;
    if ((count _dc) < 2) exitWith { "" };
    private _dump = _dc select 0;
    private _ci = _dc select 1;
    if (!((_dump isEqualType []) && {(count _dump) >= 6})) exitWith { "" };
    private _class = _dump select 2;
    if (!(_class isEqualType "")) then { _class = ""; };
    private _ap = [];
    {
        private _av = _dump select (_x select 1);
        if (!(_av isEqualTo [])) then {
            _ap pushBack ((_x select 0) + "=" + ([_av] call EEM_fnc_digestJson));
        };
    } forEach [["description", 4], ["name", 3]];
    _ap sort true;
    (_uuid + "|" + ([_ci] call EEM_fnc_kindAt) + "|" + _class + "|" + ([_dump select 0] call EEM_fnc_milliStr) + "|" + ([_dump select 1] call EEM_fnc_milliStr) + "|" + (_ap joinString ";"))
