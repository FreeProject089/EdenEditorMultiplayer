    // Whether a "Group" link starts at a vehicle (an object that is not a person).
    // Eden reports such a link only while the vehicle has crew: it is the crew's group
    // seen from the vehicle, derived from the crew's own links and x.crew seats. Removing
    // it in Eden ungroups the whole crew, so it is never echoed as a removal and a remote
    // removal of it is never applied (two-PC run 2026-12-02: revs 98, 115, 233 removed it
    // on the author's PC, which regrouped the crew and then lost it).
    //   [type, fromEntity] call EEM_fnc_connDerived  ->  bool
    params [["_type", ""], ["_from", objNull]];
    if (!(_type isEqualTo "Group")) exitWith { false };
    if (!(_from isEqualType objNull)) exitWith { false };
    if (isNull _from) exitWith { false };
    !(_from isKindOf "CAManBase")
