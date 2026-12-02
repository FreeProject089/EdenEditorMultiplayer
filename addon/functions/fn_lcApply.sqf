    // Applies a remote op to an Eden layer or editor comment (fn_lcCapture has the model).
    //   [type, uuid, payload] call EEM_fnc_lcApply  ->  true when the op was one of these (handled,
    //   applied or refused with a log line), false when it belongs to the ordinary entity path.
    // Called by fn_applyDispatch before its switch. Every write is read back, and the baseline of
    // fn_lcCapture is set from the read-back, so the change is not sent back as a local edit.
    // Engine forms used (unmeasured until a real run; each logs its outcome):
    //   layer:   (-1) add3DENLayer name, set3DENAttribute ["Name"/"Visibility"/"Transformation", v],
    //            remove3DENLayer id
    //   comment: create3DENEntity ["Comment", "", position], set3DENAttribute ["Name"/"Description"/
    //            "position", v], delete3DENEntities [id]
    params [["_type", "", [""]], ["_uuid", "", [""]], ["_pl", createHashMap, [createHashMap]]];
    private _u2k = missionNamespace getVariable ["EEM_lcU2K", createHashMap];
    private _base = missionNamespace getVariable ["EEM_lcBase", createHashMap];
    private _key = _u2k getOrDefault [_uuid, ""];
    private _kind = "";
    if (_type == "entity.create") then { _kind = _pl getOrDefault ["kind", ""]; };
    if (!(_kind isEqualType "")) then { _kind = ""; };
    if ((_key == "") && {!(_kind in ["Layer", "Comment"])}) exitWith { false };
    if (_key != "") then { _kind = ["Comment", "Layer"] select ((_key select [0, 1]) == "L"); };
    private _id = -1;
    if (_key != "") then { _id = parseNumber (_key select [1]); };
    // Eden attribute name of each synced field.
    private _attrName = createHashMapFromArray [["name", "Name"], ["description", "Description"], ["x.visibility", "Visibility"], ["x.transformation", "Transformation"], ["position", "position"]];
    private _ok = false;
    private _f = createHashMap;

    if (_type == "entity.create") exitWith {
        if (_key != "") exitWith {
            diag_log text format ["[EEM] lcApply create %1 uuid=%2: already here as %3, nothing done", _kind, _uuid, _key];
            true
        };
        private _at = _pl getOrDefault ["attrs", createHashMap];
        if (!(_at isEqualType createHashMap)) then { _at = createHashMap; };
        private _nm = _at getOrDefault ["name", ""];
        if ((!(_nm isEqualType "")) || {(count _nm) > 120}) then { _nm = ""; };
        if (_kind == "Layer") then {
            // A layer of that name this client does not sync yet (made by an a._layer path, or
            // opened with the mission) is adopted rather than duplicated.
            // After a rebase such a layer is in the baseline under a uuid minted here and never
            // announced (EEM_lcMinted): it is adopted too, and the minted uuid is dropped.
            private _live = ["read"] call EEM_fnc_lcCapture;
            private _mint = missionNamespace getVariable ["EEM_lcMinted", createHashMap];
            {
                if ((_id < 0) && {(_y select 0) == "Layer"} && {((_y select 2) getOrDefault ["name", ""]) isEqualTo _nm}) then {
                    private _bu = (_base getOrDefault [_x, [""]]) select 0;
                    if ((!(_x in _base)) || {_bu in _mint}) then {
                        _id = _y select 1;
                        if (_bu != "") then { _u2k deleteAt _bu; _mint deleteAt _bu; };
                    };
                };
            } forEach _live;
            if (_id >= 0) then { diag_log text format ["[EEM] lcApply create Layer uuid=%1: adopted the local layer %2 (%3)", _uuid, _id, _nm]; };
            if (_id < 0) then {
                private _nid = (-1) add3DENLayer _nm;
                if (!isNil "_nid") then { if (_nid isEqualType 0) then { _id = _nid; }; };
            };
            _key = "L" + str _id;
        } else {
            private _pos = _pl getOrDefault ["position", [0, 0, 0]];
            if ((!(_pos isEqualType [])) || {(count _pos) != 3} || {!((_pos findIf { !(_x isEqualType 0) }) < 0)}) then { _pos = [0, 0, 0]; };
            private _cid = create3DENEntity ["Comment", "", _pos];
            if (!isNil "_cid") then { if (_cid isEqualType 0) then { _id = _cid; }; };
            _key = "C" + str _id;
        };
        if (_id < 0) exitWith {
            diag_log text format ["[EEM] lcApply create %1 FAILED uuid=%2 name=%3 (the engine returned no id)", _kind, _uuid, _nm];
            true
        };
        // The fields of the payload, each read back.
        {
            if ((_x in _attrName) && {_x != "position"}) then {
                _id set3DENAttribute [(_attrName get _x), _y];
            };
        } forEach _at;
        _f = ["fields", _kind, _id] call EEM_fnc_lcCapture;
        _base set [_key, [_uuid, _f]];
        _u2k set [_uuid, _key];
        missionNamespace setVariable ["EEM_lcBase", _base];
        missionNamespace setVariable ["EEM_lcU2K", _u2k];
        _ok = (_f getOrDefault ["name", "?"]) isEqualTo _nm;
        diag_log text format ["[EEM] lcApply create %1 uuid=%2 id=%3 name=%4 read back=%5 ok=%6", _kind, _uuid, _id, _nm, _f, _ok];
        true
    };

    if (_key == "") exitWith {
        diag_log text format ["[EEM] lcApply %1 SKIP uuid=%2 (layer / comment unresolved)", _type, _uuid];
        true
    };

    if (_type == "entity.delete") exitWith {
        if (_kind == "Layer") then { remove3DENLayer _id; } else { delete3DENEntities [_id]; };
        private _still = (["read"] call EEM_fnc_lcCapture) getOrDefault [_key, []];
        _base deleteAt _key;
        _u2k deleteAt _uuid;
        missionNamespace setVariable ["EEM_lcBase", _base];
        missionNamespace setVariable ["EEM_lcU2K", _u2k];
        diag_log text format ["[EEM] lcApply delete %1 uuid=%2 id=%3 gone=%4", _kind, _uuid, _id, (count _still) == 0];
        true
    };

    private _field = "";
    private _val = nil;
    if (_type == "entity.transform") then {
        _field = "position";
        _val = _pl getOrDefault ["position", []];
        if ((!(_val isEqualType [])) || {(count _val) != 3}) then { _field = ""; };
    };
    if (_type == "entity.attribute") then {
        _field = _pl getOrDefault ["key", ""];
        if (!(_field isEqualType "")) then { _field = ""; };
        _val = _pl getOrDefault ["value", ""];
    };
    if ((_field == "") || {!(_field in _attrName)} || {(_kind == "Layer") && {_field in ["description", "position"]}} || {(_kind == "Comment") && {_field in ["x.visibility", "x.transformation"]}}) exitWith {
        diag_log text format ["[EEM] lcApply %1 REFUSED %2 uuid=%3 field=%4 (not a synced field of this kind)", _type, _kind, _uuid, _field];
        true
    };
    if (isNil "_val") exitWith {
        diag_log text format ["[EEM] lcApply %1 REFUSED %2 uuid=%3 field=%4 (no value)", _type, _kind, _uuid, _field];
        true
    };
    if ((_field in ["name", "description"]) && {(!(_val isEqualType "")) || {(count _val) > 4000}}) exitWith {
        diag_log text format ["[EEM] lcApply %1 REFUSED %2 uuid=%3 field=%4 (not a bounded string)", _type, _kind, _uuid, _field];
        true
    };
    if ((_field in ["x.visibility", "x.transformation"]) && {!(_val isEqualType true)}) exitWith {
        diag_log text format ["[EEM] lcApply %1 REFUSED %2 uuid=%3 field=%4 (not a boolean)", _type, _kind, _uuid, _field];
        true
    };
    _id set3DENAttribute [(_attrName get _field), _val];
    _f = ["fields", _kind, _id] call EEM_fnc_lcCapture;
    _base set [_key, [_uuid, _f]];
    missionNamespace setVariable ["EEM_lcBase", _base];
    _ok = (_f getOrDefault [_field, "?"]) isEqualTo _val;
    if ((_field == "position") && {!_ok}) then { _ok = ((_f getOrDefault ["position", [0, 0, 0]]) distance _val) < 0.01; };
    diag_log text format ["[EEM] lcApply %1 %2 uuid=%3 id=%4 %5=%6 read back=%7 ok=%8", _type, _kind, _uuid, _id, _field, _val, _f getOrDefault [_field, "?"], _ok];
    true
