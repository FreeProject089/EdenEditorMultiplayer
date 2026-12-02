    // Autotest cases AT171-AT172: Eden layers and editor comments as synced entities (fn_lcCapture,
    // fn_lcApply). A separate function with locals declared up front (AGENTS.md 4.15). Nothing is
    // sent: the capture's ops are only inspected, the applies are local. Everything made here is
    // deleted at the end (and fn_atState's restore removes layers / comments by id as well).
    // Engine forms measured here for the first time: add3DENLayer, set3DENAttribute "Name" on a
    // layer, remove3DENLayer, create3DENEntity ["Comment", ...]. A case whose engine form returns
    // nothing is a SKIP with that reason, not a FAIL.
    private _ops = [];
    private _lid = -1;
    private _ok = false;
    private _live = createHashMap;
    private _uL = "";
    private _uC = "";
    private _key = "";
    private _f = createHashMap;
    private _hit = [];
    private _svBase = +(missionNamespace getVariable ["EEM_lcBase", createHashMap]);
    private _svU2K = +(missionNamespace getVariable ["EEM_lcU2K", createHashMap]);
    private _svMint = +(missionNamespace getVariable ["EEM_lcMinted", createHashMap]);
    // Called unscheduled by fn_atCoverage (isNil): no pump capture between a change and its check.

    // AT171a - a layer made in Eden is captured as an entity.create of kind Layer with its name.
    ["rebase"] call EEM_fnc_lcCapture;
    _lid = (-1) add3DENLayer "EEM AT171";
    if (isNil "_lid") then { _lid = -1; };
    if (!(_lid isEqualType 0)) then { _lid = -1; };
    diag_log text format ["[EEM-AT] AT171 measure: add3DENLayer returned %1, Name reads %2", _lid, ["fields", "Layer", (_lid max 0)] call EEM_fnc_lcCapture];
    if (_lid < 0) then {
        ["AT171a.layerCaptured", false, "add3DENLayer returned no id", "this build did not create the test layer"] call EEM_fnc_atCheck;
    } else {
        _ops = ["capture"] call EEM_fnc_lcCapture;
        _hit = _ops select { ((_x get "type") == "entity.create") && {(((_x get "payload") getOrDefault ["kind", ""]) == "Layer")} && {((((_x get "payload") getOrDefault ["attrs", createHashMap]) getOrDefault ["name", ""]) == "EEM AT171")} };
        ["AT171a.layerCaptured", (count _hit) == 1, format ["ops=%1 matching=%2", count _ops, count _hit]] call EEM_fnc_atCheck;
        // AT171b - a rename in Eden is captured as entity.attribute name.
        _lid set3DENAttribute ["Name", "EEM AT171 renamed"];
        _ops = ["capture"] call EEM_fnc_lcCapture;
        _hit = _ops select { ((_x get "type") == "entity.attribute") && {(((_x get "payload") getOrDefault ["key", ""]) == "name")} };
        ["AT171b.layerRenameCaptured", (count _hit) == 1, format ["ops=%1 (%2)", count _ops, _ops apply { _x get "type" }]] call EEM_fnc_atCheck;
        // AT171g - that rename's undo: fn_invertOp builds an entity.attribute back to the old name
        // from the op's preimage (pure: the preimage is put in EEM_myPreimages and taken out again).
        if ((count _hit) == 1) then {
            _f = _hit select 0;
            (missionNamespace getVariable ["EEM_myPreimages", createHashMap]) set [(_f get "operationId"), (_f getOrDefault ["_pre", []])];
            _live = [_f] call EEM_fnc_invertOp;
            (missionNamespace getVariable ["EEM_myPreimages", createHashMap]) deleteAt (_f get "operationId");
            if (isNil "_live") then { _live = createHashMap; };
            ["AT171g.layerRenameInverts", ((_live getOrDefault ["type", ""]) == "entity.attribute") && {(((_live getOrDefault ["payload", createHashMap]) getOrDefault ["key", ""]) == "name")} && {(((_live getOrDefault ["payload", createHashMap]) getOrDefault ["value", ""]) isEqualTo "EEM AT171")}, format ["inverse=%1", _live]] call EEM_fnc_atCheck;
        } else {
            ["AT171g.layerRenameInverts", false, "no rename op", "AT171b captured no rename op"] call EEM_fnc_atCheck;
        };
        remove3DENLayer _lid;
        _ops = ["capture"] call EEM_fnc_lcCapture;
        _hit = _ops select { (_x get "type") == "entity.delete" };
        ["AT171c.layerDeleteCaptured", (count _hit) == 1, format ["ops=%1", count _ops]] call EEM_fnc_atCheck;
    };

    // AT171d - a remote layer create, rename and delete applied here, each read back.
    _uL = call EEM_fnc_newUuid;
    _ok = ["entity.create", _uL, createHashMapFromArray [["kind", "Layer"], ["class", ""], ["position", [0, 0, 0]], ["attrs", createHashMapFromArray [["name", "EEM AT171 remote"]]]]] call EEM_fnc_lcApply;
    _key = (missionNamespace getVariable ["EEM_lcU2K", createHashMap]) getOrDefault [_uL, ""];
    if (_key == "") then {
        ["AT171d.layerRemoteApplied", false, format ["handled=%1, no layer made", _ok], "the engine made no layer (see the lcApply create line)"] call EEM_fnc_atCheck;
    } else {
        ["entity.attribute", _uL, createHashMapFromArray [["key", "name"], ["value", "EEM AT171 remote 2"]]] call EEM_fnc_lcApply;
        _f = ["fields", "Layer", parseNumber (_key select [1])] call EEM_fnc_lcCapture;
        _ok = (_f getOrDefault ["name", ""]) isEqualTo "EEM AT171 remote 2";
        // Nothing to send back: the apply set the baseline from the read-back.
        _ops = ["capture"] call EEM_fnc_lcCapture;
        ["AT171d.layerRemoteApplied", _ok && {(count _ops) == 0}, format ["key=%1 fields=%2 echo ops=%3", _key, _f, count _ops]] call EEM_fnc_atCheck;
        ["entity.delete", _uL, createHashMap] call EEM_fnc_lcApply;
        _live = ["read"] call EEM_fnc_lcCapture;
        ["AT171e.layerRemoteDeleted", !(_key in _live), format ["key=%1 still there=%2", _key, _key in _live]] call EEM_fnc_atCheck;
    };

    // AT172 - a remote comment: create, edit, move, delete, each read back.
    _uC = call EEM_fnc_newUuid;
    ["entity.create", _uC, createHashMapFromArray [["kind", "Comment"], ["class", ""], ["position", [172 * 10, 172 * 10, 0]], ["attrs", createHashMapFromArray [["name", "EEM AT172"], ["description", "note"]]]]] call EEM_fnc_lcApply;
    _key = (missionNamespace getVariable ["EEM_lcU2K", createHashMap]) getOrDefault [_uC, ""];
    diag_log text format ["[EEM-AT] AT172 measure: create3DENEntity Comment gave key '%1'", _key];
    if (_key == "") then {
        ["AT172a.commentRemoteApplied", false, "no comment made", "create3DENEntity [""Comment"", ...] returned no id in this build"] call EEM_fnc_atCheck;
    } else {
        ["entity.attribute", _uC, createHashMapFromArray [["key", "description"], ["value", "bridge is mined"]]] call EEM_fnc_lcApply;
        ["entity.transform", _uC, createHashMapFromArray [["position", [1730, 1730, 0]], ["rotation", [0, 0, 0]]]] call EEM_fnc_lcApply;
        _f = ["fields", "Comment", parseNumber (_key select [1])] call EEM_fnc_lcCapture;
        _ok = ((_f getOrDefault ["name", ""]) isEqualTo "EEM AT172") && {((_f getOrDefault ["description", ""]) isEqualTo "bridge is mined")} && {(((_f getOrDefault ["position", [0, 0, 0]]) distance2D [1730, 1730]) < 0.5)};
        ["AT172a.commentRemoteApplied", _ok, format ["fields=%1", _f]] call EEM_fnc_atCheck;
        ["entity.delete", _uC, createHashMap] call EEM_fnc_lcApply;
        _live = ["read"] call EEM_fnc_lcCapture;
        ["AT172b.commentRemoteDeleted", !(_key in _live), format ["key=%1 still there=%2", _key, _key in _live]] call EEM_fnc_atCheck;
    };

    // AT172c - wiring: a remote comment create and delete go through fn_applyDispatch (the path of a
    // real op, via EEM_applyQueue), not a direct fn_lcApply call.
    _uC = call EEM_fnc_newUuid;
    _hit = missionNamespace getVariable ["EEM_applyQueue", []];
    _hit pushBack ["entity.create", _uC, createHashMapFromArray [["kind", "Comment"], ["class", ""], ["position", [1740, 1740, 0]], ["rotation", [0, 0, 0]], ["attrs", createHashMapFromArray [["name", "EEM AT172c"]]]]];
    missionNamespace setVariable ["EEM_applyQueue", _hit];
    [] call EEM_fnc_applyDispatch;
    _key = (missionNamespace getVariable ["EEM_lcU2K", createHashMap]) getOrDefault [_uC, ""];
    if (_key == "") then {
        ["AT172c.commentViaDispatch", false, "applyDispatch made no comment", "create3DENEntity [""Comment"", ...] returned no id in this build (see AT172a)"] call EEM_fnc_atCheck;
    } else {
        _hit = missionNamespace getVariable ["EEM_applyQueue", []];
        _hit pushBack ["entity.delete", _uC, createHashMap];
        missionNamespace setVariable ["EEM_applyQueue", _hit];
        [] call EEM_fnc_applyDispatch;
        _live = ["read"] call EEM_fnc_lcCapture;
        ["AT172c.commentViaDispatch", !(_key in _live), format ["key=%1 created then deleted through applyDispatch, still there=%2", _key, _key in _live]] call EEM_fnc_atCheck;
    };

    // AT171f - a layer that was here before a rebase (uuid minted, never announced) is adopted by a
    // remote create of the same name instead of being duplicated.
    _lid = (-1) add3DENLayer "EEM AT171f";
    if (isNil "_lid") then { _lid = -1; };
    if (!(_lid isEqualType 0)) then { _lid = -1; };
    if (_lid < 0) then {
        ["AT171f.layerAdoptedAfterRebase", false, "add3DENLayer returned no id", "this build did not create the test layer"] call EEM_fnc_atCheck;
    } else {
        ["rebase"] call EEM_fnc_lcCapture;
        _uL = call EEM_fnc_newUuid;
        ["entity.create", _uL, createHashMapFromArray [["kind", "Layer"], ["class", ""], ["position", [0, 0, 0]], ["attrs", createHashMapFromArray [["name", "EEM AT171f"]]]]] call EEM_fnc_lcApply;
        _key = (missionNamespace getVariable ["EEM_lcU2K", createHashMap]) getOrDefault [_uL, ""];
        _hit = (values (["read"] call EEM_fnc_lcCapture)) select { ((_x select 0) == "Layer") && {(((_x select 2) getOrDefault ["name", ""]) isEqualTo "EEM AT171f")} };
        ["AT171f.layerAdoptedAfterRebase", (_key isEqualTo ("L" + str _lid)) && {(count _hit) == 1}, format ["layer=%1 key=%2 same-name layers=%3", _lid, _key, count _hit]] call EEM_fnc_atCheck;
        { remove3DENLayer ((_x select 1)); } forEach _hit;
    };

    missionNamespace setVariable ["EEM_lcBase", _svBase];
    missionNamespace setVariable ["EEM_lcU2K", _svU2K];
    missionNamespace setVariable ["EEM_lcMinted", _svMint];
    ["rebase"] call EEM_fnc_lcCapture;
    true
