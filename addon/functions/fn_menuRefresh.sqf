    // Repaint the sync dialog. Control IDs mirror RscDisplayEEM in config.cpp:
    // 13 = LED, 14 = status word, 20 = info grid, 30 = collaborator list,
    // 17 = "empty" hint. Every value is read live; nothing is decorative.
    private _d = findDisplay 313831;
    if (isNull _d) exitWith {};

    private _connected = missionNamespace getVariable ["EEM_connected", false];
    private _session = missionNamespace getVariable ["EEM_menuSession", missionNamespace getVariable ["EEM_sessionId", "-"]];
    private _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _inbox = count (missionNamespace getVariable ["EEM_inbox", []]);
    private _myOps = count (missionNamespace getVariable ["EEM_myOps", []]);
    private _locks = missionNamespace getVariable ["EEM_lockCache", []];
    private _branch = missionNamespace getVariable ["EEM_branch", "main"];
    private _snaps = missionNamespace getVariable ["EEM_snapshots", []];
    private _presence = missionNamespace getVariable ["EEM_presenceCache", []];

    // ---- connection LED + word ------------------------------------------
    private _led = _d displayCtrl 13;
    private _word = _d displayCtrl 14;
    if (_connected) then {
        _led ctrlSetBackgroundColor [0.42, 0.48, 0.23, 1];
        _word ctrlSetText "CONNECTED";
        _word ctrlSetTextColor [0.55, 0.62, 0.30, 1];
    } else {
        _led ctrlSetBackgroundColor [0.60, 0.24, 0.20, 1];
        _word ctrlSetText "OFFLINE";
        _word ctrlSetTextColor [0.78, 0.35, 0.30, 1];
    };

    // ---- info grid -------------------------------------------------------
    private _snapTxt = "—";
    if ((count _snaps) > 0) then {
        private _lastS = _snaps select ((count _snaps) - 1);
        _snapTxt = format ["%1 @ r%2", _lastS select 1, _lastS select 0];
    };
    private _desync = missionNamespace getVariable ["EEM_desyncAt", -1];
    private _desyncTxt = "<t color='#4E5B62'>no</t>";
    private _desyncCol = "#4E5B62";
    if (_desync >= 0) then {
        _desyncTxt = "<t color='#C8963C'>YES — restore suggested</t>";
        _desyncCol = "#C8963C";
    };
    private _branchCol = "#7D8892";
    if (_branch != "main") then { _branchCol = "#8B9C4E"; };
    private _opsCol = "#7D8892";
    if (_inbox > 0) then { _opsCol = "#C8963C"; };

    private _row = "<t size='0.9' color='#69737A'>%1</t>  <t size='0.9' color='%2'>%3</t>";
    private _txt = "";
    _txt = _txt + format [_row, "SESSION", "#7D8892", _session] + "<br/>";
    _txt = _txt + format [_row, "REVISION", "#7D8892", format ["r%1", _rev]] + "<br/>";
    _txt = _txt + format [_row, "BRANCH", _branchCol, _branch] + "<br/>";
    _txt = _txt + format [_row, "ENTITIES", "#7D8892", format ["%1 tracked", count _base]] + "<br/>";
    _txt = _txt + format [_row, "MY OPS", "#7D8892", format ["%1 queued", _myOps]] + "<br/>";
    _txt = _txt + format [_row, "INBOX", _opsCol, format ["%1 pending", _inbox]] + "<br/>";
    _txt = _txt + format [_row, "LOCKS", "#7D8892", format ["%1 held", count _locks]] + "<br/>";
    _txt = _txt + format [_row, "SNAPSHOTS", "#7D8892", format ["%1  (%2)", count _snaps, _snapTxt]] + "<br/>";
    _txt = _txt + format [_row, "DESYNC", _desyncCol, _desyncTxt];
    ((_d displayCtrl 20) ctrlSetStructuredText (parseText _txt));

    // ---- collaborator list ----------------------------------------------
    private _list = _d displayCtrl 30;
    private _empty = _d displayCtrl 17;
    lbClear _list;
    private _me = missionNamespace getVariable ["EEM_clientId", "?"];
    private _rows = [];
    // You are always row 0, even alone: seeing your own selection is the point
    // of the panel, and a solo client must not see an empty list.
    private _mySel = missionNamespace getVariable ["EEM_selectionCache", []];
    private _mine = format ["%1  <t color='#8B9C4E'>[you]</t>", _me];
    if ((count _mySel) > 0) then { _mine = _mine + format ["  ·  %1 selected", count _mySel]; };
    _rows pushBack _mine;
    {
        private _cid = "?";
        private _sel = [];
        private _name = "";
        if (_x isEqualType createHashMap) then {
            _cid = _x getOrDefault ["clientId", "?"];
            _sel = _x getOrDefault ["selection", []];
            _name = _x getOrDefault ["name", ""];
        } else {
            if (_x isEqualType []) then {
                if ((count _x) > 0) then { _cid = _x select 0; };
                if ((count _x) > 1) then { _name = _x select 1; };
            };
        };
        // Skip our own row: it is already shown above with live selection.
        if (_cid != _me) then {
            private _label = _cid;
            if (_name != "") then { _label = format ["%1 (%2)", _name, _cid]; };
            private _selTxt = "";
            if ((count _sel) > 0) then { _selTxt = format ["  ·  %1 selected", count _sel]; };
            _rows pushBack (format ["%1%2", _label, _selTxt]);
        };
    } forEach _presence;

    if ((count _presence) == 0) then {
        _empty ctrlShow true;
        _empty ctrlSetText "no other collaborators reported yet";
    } else {
        _empty ctrlShow false;
    };
    { _list lbAdd _x; } forEach _rows;
