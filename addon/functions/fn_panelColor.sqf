    // Set the colour other people see for this client, from a hex string the page
    // sent. The page validates too (live preview), but the page is not a trust
    // boundary, so the same check runs here through EEM_fnc_colorHex, the ONE hex
    // parser in the addon.
    //
    //   ["#ffb000"] call EEM_fnc_panelColor  ->  {ok:true, hex:"#FFB000"}
    //                                            {ok:false, error:"bad-color"}
    //
    // The value is stored as [r,g,b] in 0..1, which is what fn_sendPresence puts
    // in every presence frame. The SERVER still decides which colours it accepts;
    // this only refuses what is not a colour at all.
    params [["_hex", "", [""]]];
    private _r = ["toRgb", _hex] call EEM_fnc_colorHex;
    private _good = _r select 0;
    if (!_good) exitWith {
        diag_log text format ["[EEM] panelColor: %1 is not a colour, refused", _hex];
        [(["panel.msg.colorBad", _hex] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        createHashMapFromArray [["ok", false], ["error", "bad-color"], ["msg", (["panel.msg.colorBad", _hex] call EEM_fnc_tr)]]
    };
    private _rgb = _r select 1;
    missionNamespace setVariable ["EEM_myColor", _rgb];
    profileNamespace setVariable ["EEM_myColor", _rgb];
    saveProfileNamespace;
    private _back = ["toHex", _rgb] call EEM_fnc_colorHex;
    private _norm = _back select 1;
    diag_log text format ["[EEM] panelColor: colour set to %1", _norm];
    [(["panel.msg.colorSet", _norm] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    createHashMapFromArray [["ok", true], ["hex", _norm]]
