    // "Merge my copy back", and the explicit merges of the Branch page.
    //
    //   ["fail"] call EEM_fnc_dockMerge             my branch -> the branch I came from (or main);
    //                                               refuses on conflict and lists them
    //   ["ours"] / ["theirs"] call ...              resolve the merge that was just refused:
    //                                               ours = the target keeps its version of each
    //                                               conflicting object, theirs = my copy wins
    //   [from, into, strategy] call ...             an explicit merge (Branch page, Merge into...)
    //
    // The verdict is a server frame (branch.merged / branch.mergeFailed); fn_dockTap turns it
    // into a clear summary. Who may merge into what is the SERVER's decision (main: host/admin).
    private _from = "";
    private _into = "";
    private _strat = "fail";
    private _mine = false;
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    private _pend = missionNamespace getVariable ["EEM_dockPending", []];
    if ((count _this) >= 3) then {
        _from = _this select 0;
        _into = _this select 1;
        _strat = _this select 2;
    } else {
        _strat = _this param [0, "fail", [""]];
        if (_strat != "fail") then {
            if ((count _pend) != 2) exitWith {
                ["There is no refused merge to resolve", 1] call EEM_fnc_dockNote;
            };
            _from = _pend select 0;
            _into = _pend select 1;
        } else {
            _from = _cur;
            _into = missionNamespace getVariable ["EEM_dockFrom", "main"];
            if (_into == _from) then { _into = "main"; };
        };
        _mine = (_from == _cur);
    };
    if (_from == "") exitWith { false };
    if (_from == "main") exitWith {
        ["You are on main: there is no copy to merge. Click Work on my own copy first", 1] call EEM_fnc_dockNote;
        false
    };
    missionNamespace setVariable ["EEM_dockMergeMine", _mine];
    missionNamespace setVariable ["EEM_dockPending", []];
    missionNamespace setVariable ["EEM_dockMergeLast", createHashMap];
    missionNamespace setVariable ["EEM_dockActAt", diag_tickTime];
    private _a = createHashMapFromArray [["from", _from], ["into", _into], ["strategy", _strat]];
    private _msg = format ["Merging %1 into %2 (%3) ...", _from, _into, _strat];
    [ "branch.merge", _a, _msg ] call EEM_fnc_dockCall;
    true
