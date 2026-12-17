    // A prefs.state frame: another player offers their editor preferences (fn_eprefShare on their PC).
    //   [msg] call EEM_fnc_onPrefsOffer  ->  true when the offer is now waiting for this player
    // Not intrusive by design: nothing is written here. The offer waits in uiNamespace (it survives
    // an Eden preview, AGENTS.md 4.26) for the Editor preferences card of Settings, and one Eden
    // notification says who offers; no dialog opens and nothing takes the focus.
    // Dropped, each with a log line: my own offer, a malformed one, every offer while this player
    // has turned offers off (profile EEM_eprefOffersOff), an offer from a player this one chose to
    // "never" hear from again, the same offer already answered "not now" (profile EEM_eprefRefused),
    // and an offer that would change nothing here.
    params [["_m", createHashMap, [createHashMap]]];
    private _cid = _m getOrDefault ["clientId", ""];
    if (!(_cid isEqualType "") || {_cid == ""}) exitWith { diag_log "[EEM] prefs offer dropped: no clientId"; false };
    if (_cid isEqualTo (missionNamespace getVariable ["EEM_clientId", ""])) exitWith { diag_log "[EEM] prefs offer dropped: my own"; false };
    private _nm = _m getOrDefault ["name", _cid];
    if (!(_nm isEqualType "")) then { _nm = _cid; };
    if ((count _nm) > 32) then { _nm = _nm select [0, 32]; };
    if ((profileNamespace getVariable ["EEM_eprefOffersOff", false]) isEqualTo true) exitWith {
        diag_log text format ["[EEM] prefs offer from %1 dropped: offers are turned off on this PC", _nm];
        false
    };
    private _items = _m getOrDefault ["items", []];
    if (!(_items isEqualType [])) exitWith { diag_log text format ["[EEM] prefs offer from %1 dropped: items is %2, not a list", _nm, typeName _items]; false };
    private _refused = profileNamespace getVariable ["EEM_eprefRefused", []];
    if (!(_refused isEqualType [])) then { _refused = []; };
    if (("n:" + (toLower _nm)) in _refused) exitWith {
        diag_log text format ["[EEM] prefs offer from %1 dropped: this player chose never to hear from them", _nm];
        false
    };
    // Only plain [id, number or bool] pairs are kept, 32 at most; fn_eprefDiff judges each again
    // against this PC's values when the card is painted and when the player accepts, so the list
    // shown is never older than what Accept writes.
    _items = (_items select [0, 32]) select { (_x isEqualType []) && {(count _x) == 2} && {(_x select 0) isEqualType ""} && {((_x select 1) isEqualType 0) || {(_x select 1) isEqualType true}} };
    // One value per id, ids in order: the same offer gives the same hash whatever order it was sent in.
    private _byId = createHashMapFromArray _items;
    private _ids = keys _byId;
    _ids sort true;
    _items = _ids apply { [_x, (_byId get _x)] };
    private _rows = [call EEM_fnc_eprefRead, _items] call EEM_fnc_eprefDiff;
    if ((count _rows) == 0) exitWith { diag_log text format ["[EEM] prefs offer from %1 dropped: it would change nothing here", _nm]; false };
    // The offer itself is what "not now" remembers, not its difference with this PC: changing a value
    // here does not bring a refused offer back.
    private _h = hashValue (str [toLower _nm, _items]);
    if (("o:" + _h) in _refused) exitWith {
        diag_log text format ["[EEM] prefs offer from %1 dropped: the same offer was already answered not now", _nm];
        false
    };
    uiNamespace setVariable ["EEM_eprefPending", [_cid, _nm, _items, _h]];
    diag_log text format ["[EEM] prefs offer from %1 waiting: %2 change(s) %3", _nm, count _rows, _rows];
    [(["eprefs.offer", _nm] call EEM_fnc_tr), 0] call EEM_fnc_notify;
    [] call EEM_fnc_dockRefresh;
    true
