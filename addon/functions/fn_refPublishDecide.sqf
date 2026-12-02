    // Reference copy: publish this PC's mission.sqm after a local save, or not. Pure (AT138).
    //   [complete, isHost, role, refAgeSec, lastPubAt, now] call EEM_fnc_refPublishDecide  ->  [bool, why]
    // complete: no parked entity (every object of the session exists on this PC).
    // role: this member's role. refAgeSec: age of the session's reference copy, -1 when none.
    // lastPubAt / now: diag_tickTime of the last publish from this PC and now.
    // The host publishes whenever its scene is complete; another complete member with the edit
    // right only when there is no reference copy or it is older than 10 min. At most once per
    // 2 min from one PC (the extension also skips a copy whose content did not change).
    if ((count _this) < 6) exitWith { diag_log "[EEM] refPublishDecide: 6 arguments expected"; [false, "bad-args"] };
    private _complete = (_this select 0) isEqualTo true;
    private _isHost = (_this select 1) isEqualTo true;
    private _role = _this select 2;
    private _age = _this select 3;
    private _last = _this select 4;
    private _now = _this select 5;
    if (!(_role isEqualType "")) then { _role = ""; };
    if (!(_age isEqualType 0)) then { _age = -1; };
    if (!(_last isEqualType 0)) then { _last = -100000; };
    if (!(_now isEqualType 0)) then { _now = 0; };
    if (!_complete) exitWith { [false, "incomplete"] };
    if (!(_role in ["host", "admin", "editor"])) exitWith { [false, "no-edit-right"] };
    if ((_now - _last) < 120) exitWith { [false, "min-2min"] };
    if (_isHost) exitWith { [true, "host"] };
    if (_age < 0) exitWith { [true, "no-reference"] };
    if (_age >= 600) exitWith { [true, "reference-old"] };
    [false, "reference-recent"]
