    // Requests a branch merge; the server decides permissions and fn_dockTap reports the verdict.
    //   ["fail"]                 my branch into the one I came from (or main), refuse on conflict
    //   ["ours"] / ["theirs"]    retry the last refused merge keeping the target's / my version
    //   [from, into, strategy]   explicit merge from the Branch page
    private _from = "";
    private _into = "";
    private _strat = "fail";
    private _mine = false;
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    private _pend = missionNamespace getVariable ["EEM_dockPending", []];
    private _noPend = false;
    if ((count _this) >= 3) then {
        _from = _this select 0;
        _into = _this select 1;
        _strat = _this select 2;
    } else {
        _strat = _this param [0, "fail", [""]];
        if (_strat != "fail") then {
            // A flag, not exitWith: exitWith would only leave this inner block.
            if ((count _pend) == 2) then {
                _from = _pend select 0;
                _into = _pend select 1;
            } else {
                _noPend = true;
            };
        } else {
            _from = _cur;
            _into = missionNamespace getVariable ["EEM_dockFrom", "main"];
            if (_into == _from) then { _into = "main"; };
        };
        _mine = (_from == _cur);
    };
    if (_noPend) exitWith {
        diag_log text format ["[EEM] dockMerge: %1 asked with no refused merge pending", _strat];
        ["There is no refused merge to resolve", 1] call EEM_fnc_dockNote;
        false
    };
    if (_from == "") exitWith { diag_log "[EEM] dockMerge: no source branch, nothing sent"; false };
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
