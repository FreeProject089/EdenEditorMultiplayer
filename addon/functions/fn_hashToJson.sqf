    params ["_h"];
    private _parts = [];
    { _parts pushBack format ['"%1":%2', _x, ([_y] call EEM_fnc_valToJson)]; } forEach _h;
    "{" + (_parts joinString ",") + "}"
