    // Repaints the main-menu EEM screen: server status, session list, footer. Cheap when idle.
    //   [] call EEM_fnc_mainScreenRefresh  ->  true, false when the screen is not open
    private _d = uiNamespace getVariable ["EEM_mmDisplay", displayNull];
    if (isNull _d) exitWith { false };
    private _url = missionNamespace getVariable ["EEM_menuUrl", ""];
    private _ext = uiNamespace getVariable ["EEM_mmExt", ""];
    private _rows = missionNamespace getVariable ["EEM_dockLobbies", []];
    if (!(_rows isEqualType [])) then { _rows = []; };
    private _st = "";
    private _hint = uiNamespace getVariable ["EEM_edenHint", ""];
    private _note = uiNamespace getVariable ["EEM_mmNote", ""];
    private _on = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    private _ws = (missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true;
    // The server in plain words first (this PC, your network, the internet), the address after it.
    private _lu = toLower _url;
    private _where = ["main.where.lan", _url] call EEM_fnc_tr;
    if (((_lu find "://127.0.0.1") >= 0) || {(_lu find "://localhost") >= 0}) then { _where = ["main.where.local", _url] call EEM_fnc_tr; };
    if ((_lu select [0, 6]) == "wss://") then { _where = ["main.where.net", _url] call EEM_fnc_tr; };
    _st = ["main.st.off", _where] call EEM_fnc_tr;
    if (_on) then { _st = ["main.st.connecting", _where] call EEM_fnc_tr; };
    if (_ws) then { _st = ["main.st.on", _where, count _rows] call EEM_fnc_tr; };
    private _xb = [_ext] call EEM_fnc_extBlocked;
    if ((count _xb) == 2) then { _st = ["main.st.noext", ([(_xb select 1)] call EEM_fnc_tr)] call EEM_fnc_tr; };
    if (_hint != "") then { _st = _st + " " + _hint; };
    (_d displayCtrl 313990) ctrlSetText _st;
    if (_note == "") then { _note = ["main.hint"] call EEM_fnc_tr; };
    (_d displayCtrl 314005) ctrlSetText _note;
    (_d displayCtrl 314019) ctrlSetText ([true] call EEM_fnc_langLabel);
    // The list is rebuilt only when the rows changed, so a selection survives the refresh.
    private _sig = str _rows;
    if (_sig isEqualTo (uiNamespace getVariable ["EEM_mmSig", ""])) exitWith { true };
    uiNamespace setVariable ["EEM_mmSig", _sig];
    private _lb = _d displayCtrl 313991;
    private _old = "";
    private _sel = lbCurSel _lb;
    if (_sel >= 0) then { _old = _lb lbData _sel; };
    private _pick = -1;
    private _k = 0;
    private _worlds = createHashMap;
    lbClear _lb;
    {
        if ((_x isEqualType []) && {(count _x) >= 4}) then {
            _lb lbAdd (_x select 0);
            _k = (lbSize _lb) - 1;
            _lb lbSetData [_k, (_x select 2)];
            _lb lbSetValue [_k, (_x select 3)];
            if ((count _x) >= 5) then { _worlds set [(_x select 2), (_x select 4)]; };
            if ((_x select 2) isEqualTo _old) then { _pick = _k; };
        };
    } forEach _rows;
    uiNamespace setVariable ["EEM_mmWorlds", _worlds];
    if (_pick >= 0) then { _lb lbSetCurSel _pick; };
    true
