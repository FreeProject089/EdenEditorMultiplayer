    // Audit: which controls are on screen but do not belong to the active tab?
    //
    // Split out of fn_menuTab for a concrete reason, not a stylistic one. Written
    // inline it needs for -> if -> forEach, and the preprocessor answers "Error {
    // manquante" on a line whose braces are balanced. Two attempts, same answer,
    // same reported line. A preprocessor that miscounts braces is not going to be
    // reasoned about in the same file as the code it is auditing - one function
    // per file is also the repo's own rule (AGENTS section 3, on namespaces).
    //
    // This is the diagnostic that the screenshot of the GIT tab called for: the
    // Join hint, the lobby list and the eight colour cells were all drawn on top
    // of the GIT panel, and ownership was provably correct - every idc is in
    // exactly one group and check_dialog fails the build otherwise. So the
    // question ownership cannot answer is whether `ctrlShow false` actually
    // reached the control. Two answers are possible and they are different bugs:
    //
    //   - displayCtrl returns NULL: the display cannot hand the control back, so
    //     the ctrlShow never ran and the control is visible by default.
    //   - ctrlVisible is still true: the command ran and had no effect.
    //
    // Silent when everything is correct, which is the only acceptable default for
    // something that runs on every tab switch.
    params ["_tab"];
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {
        diag_log "[EEM] menuTabAudit: display not found";
    };

    private _all = [
        30, 31, 32, 33, 34, 35, 36, 37, 38, 79,
        40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 60, 61, 62, 63, 78,
        50, 52, 53, 100, 101, 102, 103, 110, 111, 112, 113, 114, 120, 121, 122, 123, 124,
        80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 200, 201, 202, 203, 204, 205, 206, 207,
        129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143
    ];
    private _mine = missionNamespace getVariable ["EEM_menuTabOwned", []];
    private _bad = 0;
    {
        private _c = _d displayCtrl _x;
        private _why = "";
        if (_mine find _x < 0) then {
            if (isNull _c) then {
                _why = "NULL";
            } else {
                if (ctrlVisible _c) then {
                    _why = "VISIBLE";
                };
            };
            if (_why != "") then {
                _bad = _bad + 1;
            };
            if (_why != "") then {
                diag_log text format ["[EEM] menuTabAudit: idc %1 tab %2 %3", _x, _tab, _why];
            };
        };
    } forEach _all;
    if (_bad > 0) then {
        diag_log text format ["[EEM] menuTabAudit: %1 control(s) of the wrong panel on screen", _bad];
    };
