    params ["_name", "_strategy"];
    if (!(_name isEqualType "")) then { _name = ""; };
    if (!(_strategy isEqualType "")) then { _strategy = "ours"; };

    // The name is MANDATORY. The old code built the body, sent it, and only
    // then complained that the name was missing: the server received a merge
    // with name="" and had to reject it, and the user still saw the error.
    // Validate before sending.
    if (_name == "") exitWith {
        systemChat "[EEM] merge needs a branch name, and an optional strategy: ours (default), theirs, fail";
        systemChat "[EEM] from the console: [] call EEM_fnc_menuBranchMerge with (name) and (ours|theirs|fail)";
    };

    // The name is user input, so it must be escaped. The old format inserted it
    // raw into the JSON body: a quote in a branch name produced malformed JSON
    // and the frame was dropped silently. EEM_fnc_jsonEscape is what the
    // sibling functions (create/switch) already do.
    private _body = format [',"name":"%1"', ([_name] call EEM_fnc_jsonEscape)];
    if (_strategy != "") then {
        _body = _body + format [',"strategy":"%1"', ([_strategy] call EEM_fnc_jsonEscape)];
    };
    ["branch.merge", _body] call EEM_fnc_sendCtrl;
    systemChat format ["[EEM] merging %1 (strategy %2)...", _name, _strategy];
