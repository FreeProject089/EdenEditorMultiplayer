    // Ask the server to merge a branch into the current one.
    //   [name, strategy] call EEM_fnc_menuBranchMerge
    params ["_name", "_strategy"];
    if (!(_name isEqualType "")) then { _name = ""; };
    if (!(_strategy isEqualType "")) then { _strategy = "ours"; };

    // Validate before sending: the server would only reject an empty name.
    if (_name == "") exitWith {
        [(["msg.createNeedsName"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
        [(["msg.createHowto"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };

    // User input: a raw quote would make malformed JSON and the frame would be dropped.
    private _body = format [',"name":"%1"', ([_name] call EEM_fnc_jsonEscape)];
    if (_strategy != "") then {
        _body = _body + format [',"strategy":"%1"', ([_strategy] call EEM_fnc_jsonEscape)];
    };
    ["branch.merge", _body] call EEM_fnc_sendCtrl;
    [(["msg.merging", _name, _strategy] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
