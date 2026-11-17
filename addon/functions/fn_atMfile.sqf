    // Autotest cases AT102-AT105: 0.4.8 mission files. Called by fn_atCoverage. In a function of its
    // own (every local declared at the top, assigned below) so that a form the preprocessor refuses
    // here can only take these four cases out, never the rest of the coverage run.
    //
    // The disk work is in the extension (proved out of engine by extension/mfile_selftest.py). Here:
    // the same path rules through callExtension, the status contract, the dock text, the note
    // dispatch, and the raw getMissionPath of THIS Eden (measured and logged, never asserted: what
    // Eden returns is the open question). Nothing here writes to the mission or sends to a server.
    private _r = [];
    private _sqm = "";
    private _sqf = "";
    private _trav = "";
    private _s = "";
    private _f = [];
    private _t = "";
    private _w = "";
    private _t2 = "";
    private _co = "";
    private _n = createHashMap;
    private _l = [];
    private _p = "";
    private _ok = false;

    _r = "EEM" callExtension ["mfile.check", ["mission.sqm"]];
    if (_r isEqualType []) then { if ((count _r) > 0) then { _sqm = _r select 0; }; };
    _r = "EEM" callExtension ["mfile.check", ["scripts/fn_spawn.sqf"]];
    if (_r isEqualType []) then { if ((count _r) > 0) then { _sqf = _r select 0; }; };
    _r = "EEM" callExtension ["mfile.check", ["../init.sqf"]];
    if (_r isEqualType []) then { if ((count _r) > 0) then { _trav = _r select 0; }; };
    _ok = (_sqm == "mfile-excluded") && {(_sqf == "ok|sqf|1|1")} && {(_trav == "mfile-bad-path")};
    if (_sqm == "") then {
        ["AT102.mfilePathRules", false, "extension absent or older than 1.5.0 (no mfile.check)", "no 0.4.8 extension loaded"] call EEM_fnc_atCheck;
    } else {
        ["AT102.mfilePathRules", _ok, format ["sqm=%1 sqf=%2 traversal=%3", _sqm, _sqf, _trav]] call EEM_fnc_atCheck;
    };

    _r = "EEM" callExtension ["mfile.status", []];
    if (_r isEqualType []) then { if ((count _r) > 0) then { _s = _r select 0; }; };
    _f = _s splitString "|";
    _ok = ((count _f) == 10);
    if (_ok) then { _ok = ((_f select 0) in ["off", "disabled", "no-server", "waiting-save", "waiting-host", "wrong-mission", "locked", "syncing", "synced"]); };
    if (_s == "") then {
        ["AT103a.mfileStatusContract", false, "no status", "no 0.4.8 extension loaded"] call EEM_fnc_atCheck;
    } else {
        ["AT103a.mfileStatusContract", _ok, format ["status=%1", _s]] call EEM_fnc_atCheck;
    };

    _t = ["synced|3|0|0|OpT.Altis|-|0|1|C:/x|3"] call EEM_fnc_mfileStatusText;
    _w = ["mfile.status.synced", "3"] call EEM_fnc_tr;
    ["AT103b.mfileDockText", _t == _w, format ["text=%1 want=%2", _t, _w]] call EEM_fnc_atCheck;
    _t2 = ["synced|3|0|1|OpT.Altis|init.sqf (Alice, Bob)|1|0|C:/x|3"] call EEM_fnc_mfileStatusText;
    _co = ["mfile.status.codeOff"] call EEM_fnc_tr;
    _ok = ((_t2 find "init.sqf") >= 0) && {((_t2 find _co) >= 0)};
    ["AT103c.mfileDockConflictCodeOff", _ok, format ["text=%1", _t2]] call EEM_fnc_atCheck;

    _n = createHashMapFromArray [["v", 1], ["kind", "mfile.note"], ["action", "sent"], ["path", "at104.txt"], ["by", ""], ["reason", ""]];
    missionNamespace setVariable ["EEM_mfLastNote", []];
    [_n] call EEM_fnc_dispatchMsg;
    _l = missionNamespace getVariable ["EEM_mfLastNote", []];
    _ok = (_l isEqualType []) && {((count _l) == 4)};
    if (_ok) then { _ok = ((_l select 1) == "at104.txt"); };
    ["AT104.mfileNoteDispatched", _ok, format ["last note=%1", _l]] call EEM_fnc_atCheck;

    _p = getMissionPath "";
    diag_log text format ["[EEM-AT] AT105 measured: getMissionPath=<%1> missionName=<%2> worldName=<%3> profileName=<%4> status=<%5>", _p, missionName, worldName, profileName, _s];
    ["AT105.missionPathMeasured", false, format ["getMissionPath=<%1> missionName=<%2>", _p, missionName], "measurement only: read the RPT line [EEM-AT] AT105 measured"] call EEM_fnc_atCheck;
    true
