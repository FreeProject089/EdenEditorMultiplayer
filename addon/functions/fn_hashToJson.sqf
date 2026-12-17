    // Serialise a HashMap as a JSON object (keys are not escaped).
    //   [hashmap] call EEM_fnc_hashToJson  ->  "{...}"
    params ["_h"];
    private _parts = [];
    // The value is joined with +, not format: a long text must never meet a format length limit.
    // Positions and rotations travel with exactly 3 decimals: the digest is read from that text.
    {
        if (_x in ["position", "rotation"]) then { _parts pushBack format ['"%1":%2', _x, ([_y] call EEM_fnc_vecToJson)]; };
        if (!(_x in ["position", "rotation"])) then { _parts pushBack ((format ['"%1":', _x]) + ([_y] call EEM_fnc_valToJson)); };
    } forEach _h;
    "{" + (_parts joinString ",") + "}"
