    // Turn a presence.state frame into what fn_drawPresence draws.
    //   [clients] call EEM_fnc_presenceBuild  ->  true      called by onPresenceState
    // All expensive work (view cones, entity lookups, bounding boxes) runs here, once per
    // server frame (about 2 Hz), so Draw3D only reads plain positions.
    //   EEM_peerDraw   clientId -> record {name, col, cam, sel, editPos, editText,
    //                  seen, upd, selKey, selAt, tag, other}
    //   EEM_peerNames  clientId -> name        (used by the toasts, fn_activityFlush)
    // Own presence is skipped; a peer missing from the frame is dropped at once.
    // Fade (only with EEM_presenceActiveOnly): `seen` is when this peer's presence last
    // changed, judged by the server's updatedAt, since every frame lists every peer. The
    // sender heartbeats every 2 s, so 5 s without change means it stopped. Without
    // updatedAt nobody fades: hiding a live collaborator is the worse failure.
    params [["_clients", [], [[]]]];
    private _me = missionNamespace getVariable ["EEM_clientId", ""];
    private _now = diag_tickTime;
    private _prev = missionNamespace getVariable ["EEM_peerDraw", createHashMap];
    private _next = createHashMap;
    // Names are merged, not replaced: op.broadcast frames name their author too
    // (fn_activityNote), including authors who have sent no presence yet.
    private _names = missionNamespace getVariable ["EEM_peerNames", createHashMap];
    if ((count _names) > 200) then { _names = createHashMap; };
    private _edLabel = ["act.editing"] call EEM_fnc_tr;
    private _peerLeft = 400;
    {
        private _c = _x;
        if (_c isEqualType createHashMap) then {
            private _cid = _c getOrDefault ["clientId", ""];
            if ((_cid isEqualType "") && {_cid != ""} && {_cid != _me}) then {
                private _nm = _c getOrDefault ["name", _cid];
                if !(_nm isEqualType "") then { _nm = _cid; };
                if ((count _nm) > 32) then { _nm = _nm select [0, 32]; };
                _names set [_cid, _nm];
                // A peer on another branch stays visible, labelled with the branch, but shows
                // no selection or editing badge: those name entities this scene does not hold.
                private _pb = _c getOrDefault ["branch", "main"];
                if (!(_pb isEqualType "")) then { _pb = "main"; };
                private _mineB = missionNamespace getVariable ["EEM_branch", "main"];
                private _other = false;
                if (!(_pb isEqualTo _mineB)) then { _other = true; };
                private _label = _nm;
                if (_other) then { _label = format ["%1 [%2]", _nm, _pb]; };
                private _rec = _prev getOrDefault [_cid, nil];
                if (isNil "_rec") then { _rec = createHashMap; };
                _rec set ["name", _label];
                _rec set ["other", _other];
                _rec set ["col", [_c getOrDefault ["color", []]] call EEM_fnc_colorParse];
                // Liveness (see the fade note in the header).
                private _upd = _c getOrDefault ["updatedAt", nil];
                private _changed = true;
                if (!isNil "_upd") then {
                    if ("upd" in _rec) then { _changed = !(_upd isEqualTo (_rec get "upd")); };
                    _rec set ["upd", _upd];
                };
                if (_changed || {!("seen" in _rec)}) then { _rec set ["seen", _now]; };
                // By default every listed peer is always visible; the fade applies only with
                // the "Show others only while they edit" setting (EEM_presenceActiveOnly).
                if (!(missionNamespace getVariable ["EEM_presenceActiveOnly", false])) then { _rec set ["seen", _now]; };
                // Camera: apex + four far corners, or [] when there is none.
                private _cam = _c getOrDefault ["camera", []];
                private _cone = [];
                if ((_cam isEqualType []) && {(count _cam) >= 2}) then {
                    _cone = [_cam select 0, _cam select 1] call EEM_fnc_frustum;
                };
                _rec set ["cam", _cone];
                // Selection: bounded, strings only. Rebuilt when it changed or once a second,
                // since the entities may have moved.
                private _sel = _c getOrDefault ["selection", []];
                if !(_sel isEqualType []) then { _sel = []; };
                _sel = _sel select { _x isEqualType "" };
                if ((count _sel) > 64) then { _sel = _sel select [0, 64]; };
                if (_other) then { _sel = []; };
                private _key = _sel joinString ",";
                if ((_key != (_rec getOrDefault ["selKey", "?"])) || {((_now - (_rec getOrDefault ["selAt", -10])) > 1)}) then {
                    private _items = [];
                    private _boxes = 0;
                    {
                        if (_peerLeft > 0) then {
                            private _wantBox = (_boxes < 24);
                            private _it = [_x, _wantBox] call EEM_fnc_peerItem;
                            if ((count _it) == 2) then {
                                _items pushBack _it;
                                _peerLeft = _peerLeft - 1;
                                if ((count (_it select 1)) == 8) then { _boxes = _boxes + 1; };
                            };
                        };
                    } forEach _sel;
                    _rec set ["sel", _items];
                    _rec set ["selKey", _key];
                    _rec set ["selAt", _now];
                };
                private _ed = _c getOrDefault ["editing", ""];
                if (_other) then { _ed = ""; };
                private _editPos = [];
                if ((_ed isEqualType "") && {_ed != ""}) then {
                    private _ei = [_ed, false] call EEM_fnc_peerItem;
                    if ((count _ei) == 2) then { _editPos = _ei select 0; };
                };
                _rec set ["editPos", _editPos];
                private _et = "";
                _et = format ["%1 %2", _nm, _edLabel];
                _rec set ["editText", _et];
                _next set [_cid, _rec];
            };
        };
    } forEach _clients;
    missionNamespace setVariable ["EEM_peerDraw", _next];
    missionNamespace setVariable ["EEM_peerNames", _names];
    // Clear the live ghosts of peers that left the frame.
    [diag_tickTime, (keys _next)] call EEM_fnc_liveSweep;
    true
