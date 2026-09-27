    private _d = findDisplay 313831;
    if (isNull _d) exitWith {};
    private _connected = missionNamespace getVariable ["EEM_connected", false];
    private _session = missionNamespace getVariable ["EEM_sessionId", "-"];
    private _rev = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _inbox = count (missionNamespace getVariable ["EEM_inbox", []]);
    private _myOps = count (missionNamespace getVariable ["EEM_myOps", []]);
    private _locks = missionNamespace getVariable ["EEM_lockCache", []];
    private _connTxt = if (_connected) then {"<t color='#7CFC00'>CONNECTED</t>"} else {"<t color='#FF5555'>OFFLINE</t>"};
    private _snaps = missionNamespace getVariable ["EEM_snapshots", []];
    private _snapTxt = "none";
    if ((count _snaps) > 0) then {
        private _lastS = _snaps select ((count _snaps) - 1);
        _snapTxt = format ["%1 (rev %2)", _lastS select 1, _lastS select 0];
    };
    private _desync = missionNamespace getVariable ["EEM_desyncAt", -1];
    private _desyncTxt = if (_desync < 0) then {"no"} else {"YES — restore suggested"};
    private _txt = format [
        "Status: %1<br/>Session: %2<br/>Revision: %3<br/>Entities: %4<br/>Inbox: %5<br/>My ops: %6<br/>Locks: %7<br/>Snapshots: %8 (%9)<br/>Desync: %10",
        _connTxt, _session, _rev, count _base, _inbox, _myOps, count _locks, count _snaps, _snapTxt, _desyncTxt
    ];
    ((_d displayCtrl 20) ctrlSetStructuredText (parseText _txt));
    private _list = (_d displayCtrl 30);
    lbClear _list;
    private _me = missionNamespace getVariable ["EEM_clientId", "?"];
    _list lbAdd format ["* %1 (you)", _me];
    {
        if ((_x isEqualType createHashMap) || {(_x isEqualType [])}) then {
            private _cid = "?";
            private _sel = [];
            if (_x isEqualType createHashMap) then {
                _cid = _x getOrDefault ["clientId", "?"];
                _sel = _x getOrDefault ["selection", []];
            };
            _list lbAdd format ["- %1 (%2 selected)", _cid, count _sel];
        };
    } forEach (missionNamespace getVariable ["EEM_presenceCache", []]);
