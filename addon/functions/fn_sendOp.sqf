    params ["_op"];
    // Stash the undo preimage (maker-attached "_pre", [] = none) OUTSIDE the
    // op so it never goes on the wire, then strip it before encoding.
    // (deleteAt is only called when the key exists — missing-key behavior
    // is not relied upon anywhere in this codebase.)
    private _opId = _op get "operationId";
    private _pre = [];
    private _hasPre = false;
    {
        if (_x == "_pre") then {
            _hasPre = true;
            _pre = _y;
            if (isNil "_pre") then { _pre = []; };
        };
    } forEach _op;
    private _preMap = missionNamespace getVariable ["EEM_myPreimages", createHashMap];
    _preMap set [_opId, _pre];
    missionNamespace setVariable ["EEM_myPreimages", _preMap];
    if (_hasPre) then { _op deleteAt "_pre"; };
    // Phase 12: tag the op with the branch this client is editing. The server
    // re-attributes it authoritatively (it never trusts a client-supplied
    // branch), but sending it keeps the op log readable and lets a client be
    // honest about intent. See docs/BRANCHES.md.
    _op set ["branch", missionNamespace getVariable ["EEM_branch", "main"]];
    // Record own ids for echo suppression + per-user undo stack
    private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
    _seen pushBack _opId;
    missionNamespace setVariable ["EEM_seenOpIds", _seen];
    private _my = missionNamespace getVariable ["EEM_myOps", []];
    _my pushBack _op;
    missionNamespace setVariable ["EEM_myOps", _my];
    ["EEM", "send", [([_op] call EEM_fnc_opToJson)]] call EEM_fnc_extCall;
