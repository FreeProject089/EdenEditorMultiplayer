    // What the compatibility sheets say about one attribute value.
    //   [kind, property, value] call EEM_fnc_compatRule  ->  "" when it may travel, else the reason
    // kind is an entity kind or "Mission" (property "Section.Key"). Applied both when a value is
    // read for sending and when one arrives: a neverSend attribute never travels, and a value that
    // breaks the sheet's shape rule is never written. The shape rules exist because some mods run
    // their own attribute strings through compile: "numlist" admits only an optional prefix, then
    // digits, signs, '.', 'e', 'E', ',', '[', ']' and spaces (no letter that could form a command);
    // "idlist" admits the prefix, digits and '-'. "code" marks
    // a value the mod compiles although neither its control nor its name says so (3den Enhanced
    // ENH_HoldAction keeps code strings inside an array): it travels only while EEM_allowInit is on.
    if ((count _this) < 3) exitWith { "bad call" };
    // Any attribute: a text holding "<execute" is a diary link that runs SQF when clicked, so it
    // is code (refused while EEM_allowInit is off), with or without a sheet.
    private _exe = false;
    if (!((missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true)) then {
        private _ev = "";
        if ((_this select 2) isEqualType "") then { _ev = _this select 2; };
        if ((_this select 2) isEqualType []) then { _ev = str (_this select 2); };
        _exe = (((toLower _ev) find "<execute") >= 0);
    };
    if (_exe) exitWith { "holds an <execute> link (code) while allow init code is off" };
    // Attributes the server names itself (server-rs protocol.rs compiles_entity_attr /
    // compiles_mission_attr): code whatever the value's type, with or without 3den Enhanced's sheet
    // loaded, so this game refuses exactly what the server refuses.
    private _bk = toLower (_this select 0);
    private _bp = toLower (_this select 1);
    if ((_bp select [0, 2]) in ["a.", "x."]) then { _bp = _bp select [2]; };
    private _named = ((_bk != "mission") && {_bp == "enh_holdaction"}) || {(_bk == "mission") && {_bp in ["scenario.enh_airdrop", "scenario.enh_spr"]}};
    if (_named && {!(isNil {_this select 2})} && {!((missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true)}) exitWith { "compiled by its mod (the server names it as code) while allow init code is off" };
    private _k = toLower (format ["%1|%2", _this select 0, _this select 1]);
    private _v = _this select 2;
    private _never = missionNamespace getVariable ["EEM_compatNeverMap", nil];
    if (isNil "_never") then { [] call EEM_fnc_compatScan; _never = missionNamespace getVariable ["EEM_compatNeverMap", createHashMap]; };
    private _nt = _never getOrDefault [_k, ""];
    private _rule = (missionNamespace getVariable ["EEM_compatRuleMap", createHashMap]) getOrDefault [_k, []];
    if (((count _rule) == 0) && {_nt != ""}) exitWith { format ["never sent (sheet of %1)", _nt] };
    if ((count _rule) == 0) exitWith { "" };
    private _shape = _rule select 0;
    private _pre = _rule select 1;
    private _why = "";
    if (_shape == "number") then { if (!(_v isEqualType 0)) then { _why = "not a number"; }; };
    if (_shape == "bool") then { if (!((_v isEqualType true) || {_v isEqualType 0})) then { _why = "not a boolean"; }; };
    if (_shape == "string") then { if (!(_v isEqualType "")) then { _why = "not a string"; }; };
    if (_shape == "code") then { if (!((missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true)) then { _why = "holds code while allow init code is off"; }; };
    if (_shape in ["numlist", "idlist"]) then {
        if (!(_v isEqualType "")) then { _why = "not a string"; } else {
            private _s = _v;
            if ((_pre != "") && {(_s find _pre) == 0}) then { _s = _s select [count _pre]; };
            private _allowed = toArray "0123456789-";
            if (_shape == "numlist") then { _allowed = toArray "0123456789-+.eE,[] "; };
            if (({!(_x in _allowed)} count (toArray _s)) > 0) then { _why = format ["characters outside the %1 rule", _shape]; };
        };
    };
    if (_why != "") exitWith { format ["%1 (rule of the sheet of %2)", _why, _rule select 2] };
    if (_nt != "") exitWith { format ["never sent (sheet of %1)", _nt] };
    ""
