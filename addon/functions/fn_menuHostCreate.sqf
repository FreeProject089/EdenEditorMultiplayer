    private _d = findDisplay 313831;
    if (isNull _d) exitWith { diag_log "[EEM] menuHostCreate: dialog not found" };
    private _result = _d displayCtrl 63;

    private _name = ctrlText (_d displayCtrl 43);
    private _topic = ctrlText (_d displayCtrl 45);
    private _pass = ctrlText (_d displayCtrl 61);
    private _maxRaw = ctrlText (_d displayCtrl 49);
    if !(_name isEqualType "") exitWith { diag_log "[EEM] menuHostCreate: name is not text" };
    if !(_topic isEqualType "") exitWith { diag_log "[EEM] menuHostCreate: topic is not text" };
    if !(_pass isEqualType "") exitWith { diag_log "[EEM] menuHostCreate: password is not text" };
    if !(_maxRaw isEqualType "") exitWith { diag_log "[EEM] menuHostCreate: maxPlayers is not text" };

    // Visibility is explicit state set by fn_menuSetVisibility, not a control read.
    private _visibility = missionNamespace getVariable ["EEM_hostVisibility", "public"];
    if !(_visibility isEqualType "") then { _visibility = "public"; };

    // parseNumber returns 0 for junk, and a 0-player session is nonsense, so
    // fall back to 8 and say so rather than sending an invalid value and
    // letting the server silently clamp it.
    private _max = (round parseNumber _maxRaw);
    if (_max < 1) then { _max = 8; };
    if (_max > 64) then { _max = 64; };

    // The terrain, read from `worldName`, which is a 3DEN global. It is the only
    // honest source: the client knows what it is editing and the server does
    // not, and a terrain is exactly the kind of custom string (CUP, private mod)
    // that a whitelist would reject.
    //
    // Sent at creation AND re-sent on every lobby refresh by fn_menuReportMap,
    // because the host can switch terrain after creating the room and a lobby
    // list that still says Altis is worse than one that says nothing.
    private _map = worldName;
    if !(_map isEqualType "") then { _map = ""; };
    missionNamespace setVariable ["EEM_mapName", _map];

    // Every value is escaped on the way into the JSON body: a title containing
    // a quote would otherwise produce malformed JSON and a frame dropped with
    // no error at all. That is the same defect that hit fn_menuBranchMerge.sqf.
    private _settings = format [',"title":"%1","topic":"%2","visibility":"%3","maxPlayers":%4,"password":"%5","map":"%6"',
        ([_name] call EEM_fnc_jsonEscape),
        ([_topic] call EEM_fnc_jsonEscape),
        _visibility,
        _max,
        ([_pass] call EEM_fnc_jsonEscape),
        ([_map] call EEM_fnc_jsonEscape)];

    private _body = format ['{"v":1,"kind":"session.create","settings":{%1},"name":"%2","eemVersion":"%3","clientId":"%4"}',
        _settings,
        ([profileName] call EEM_fnc_jsonEscape),
        ([missionNamespace getVariable ["EEM_eemVersion", ""]] call EEM_fnc_jsonEscape),
        ([missionNamespace getVariable ["EEM_clientId", ""]] call EEM_fnc_jsonEscape)];

    ["EEM", "send", [_body]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] lobby.create sent: %1, max %2, password %3", _visibility, _max, if (_pass == "") then { "no" } else { "yes" }];
    if (!isNull _result) then {
        _result ctrlSetTextColor [0.639, 0.749, 0.208, 1];
        _result ctrlSetText "creating...";
    };
    systemChat (["msg.creatingSession", _visibility] call EEM_fnc_tr);
