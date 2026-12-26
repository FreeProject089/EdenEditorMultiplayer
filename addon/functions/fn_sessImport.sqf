    // "Import session" in the Eden panel and the command line's `import [file]`.
    // The file is the server's history archive (kind "eem.history"), the very file "Export session"
    // writes and the EEM app writes and reads. The extension reads it (it can be megabytes) and
    // sends it to POST /admin/api/import of the server on this PC; SQF only names the file.
    //   ["begin"] call EEM_fnc_sessImport             lists the exports folder in the panel
    //   ["open", file] call EEM_fnc_sessImport        inspects one file: what it holds, then the warnings
    //   ["plan", info, world, scene, inSession, haveTerrain, missingMods] call EEM_fnc_sessImport
    //                                                 -> {lines, canOpen, replace, otherTerrain} (pure)
    //   ["mods", info] call EEM_fnc_sessImport        -> names of the mods of the file this PC lacks
    //   ["go", "open" | "new" | "replace"] call EEM_fnc_sessImport
    //                                                 imports, then opens it here, stays put, or puts
    //                                                 the file in place of this session's content
    //   ["vis"] call EEM_fnc_sessImport               Public <-> Private for the new session
    //   ["swapAsk"] call EEM_fnc_sessImport           the confirmation before "replace"
    //   ["sock"] call EEM_fnc_sessImport              -> true when the socket path is open (below)
    //   ["inspected", frame] / ["imported", frame] / ["acked", frame]
    //                                                 the server's answers (fn_dispatchMsg)
    //   ["cancel"] call EEM_fnc_sessImport
    // Two ways to the server. Through the game's socket (0.7.0, feature "sessionImport" on the
    // server this game talks to): the extension uploads the file in chunks (import.put), the server
    // checks it and answers session.import.inspect, and SQF commits it; it works on a remote server
    // and needs no admin token. Otherwise the old way: POST /admin/api/import to the server on this
    // PC (import.start), which needs the admin token that PC wrote.
    // State: uiNamespace EEM_imp {stage: "pick"|"ready"|"running", files, info, plan, vis, how,
    // via}. Nothing is sent before the player picked a file, saw what it holds and pressed a button.
    params [["_mode", "", [""]], ["_a1", ""], ["_a2", ""], ["_a3", 0], ["_a4", false], ["_a5", true], ["_a6", []]];
    private _st = uiNamespace getVariable ["EEM_imp", createHashMap];
    if (!(_st isEqualType createHashMap)) then { _st = createHashMap; };
    private _res = [];
    private _out = "";
    private _j = nil;
    private _lines = [];

    if (_mode == "errText") exitWith {
        // One literal key per reason (the translation check follows literal keys only).
        switch (_a1) do {
            case "bad-path": { ["imp.err.bad-path"] call EEM_fnc_tr };
            case "no-file": { ["imp.err.no-file"] call EEM_fnc_tr };
            case "not-session": { ["imp.err.not-session"] call EEM_fnc_tr };
            case "version": { ["imp.err.version"] call EEM_fnc_tr };
            case "too-large": { ["imp.err.too-large"] call EEM_fnc_tr };
            case "read-failed": { ["imp.err.read-failed"] call EEM_fnc_tr };
            case "no-admin": { ["imp.err.no-admin"] call EEM_fnc_tr };
            case "busy": { ["imp.err.busy"] call EEM_fnc_tr };
            // The socket path's reasons (the server's codes, and the extension's own).
            case "not-connected": { ["imp.err.not-connected"] call EEM_fnc_tr };
            case "socket-closed": { ["imp.err.socket-closed"] call EEM_fnc_tr };
            case "timeout": { ["imp.err.timeout"] call EEM_fnc_tr };
            case "import-busy": { ["imp.err.import-busy"] call EEM_fnc_tr };
            case "import-rate-limited": { ["imp.err.import-rate-limited"] call EEM_fnc_tr };
            case "rate-limited": { ["imp.err.rate-limited"] call EEM_fnc_tr };
            case "import-bad-chunk": { ["imp.err.import-bad-chunk"] call EEM_fnc_tr };
            case "import-bad-size": { ["imp.err.import-bad-size"] call EEM_fnc_tr };
            case "import-bad-sha": { ["imp.err.import-bad-sha"] call EEM_fnc_tr };
            case "nothing-staged": { ["imp.err.nothing-staged"] call EEM_fnc_tr };
            case "replace-needs-flag": { ["imp.err.replace-needs-flag"] call EEM_fnc_tr };
            case "bad-client-id": { ["imp.err.bad-client-id"] call EEM_fnc_tr };
            case "world-mismatch": { ["imp.err.world-mismatch"] call EEM_fnc_tr };
            case "code-disabled": { ["imp.err.code-disabled"] call EEM_fnc_tr };
            case "no-trash": { ["imp.err.no-trash"] call EEM_fnc_tr };
            case "trash-failed": { ["imp.err.trash-failed"] call EEM_fnc_tr };
            case "storage-full": { ["imp.err.storage-full"] call EEM_fnc_tr };
            case "bad-json": { ["imp.err.bad-json"] call EEM_fnc_tr };
            case "forbidden": { ["imp.err.forbidden"] call EEM_fnc_tr };
            case "unknown-session": { ["imp.err.unknown-session"] call EEM_fnc_tr };
            case "not-host": { ["imp.err.not-host"] call EEM_fnc_tr };
            case "bad-archive": { ["imp.err.not-session"] call EEM_fnc_tr };
            case "bad-world": { ["imp.err.bad-world"] call EEM_fnc_tr };
            // One entry of the file is wrong: the server says which one (errSay adds its words).
            case "bad-op";
            case "bad-branch";
            case "bad-snapshot";
            case "bad-author";
            case "bad-version";
            case "digest-mismatch";
            case "needs-base": { ["imp.err.content"] call EEM_fnc_tr };
            default { ["imp.err.other", _a1] call EEM_fnc_tr };
        }
    };

    if (_mode == "errSay") exitWith {
        // [code, the server's message]: the reason, then which entry and why, in the server's words.
        // Until 0.7.0 a bare "bad-op" was all the screen said.
        private _t = ["errText", _a1] call EEM_fnc_sessImport;
        private _why = [_a2, 160] call EEM_fnc_netText;
        if ((_why == "") || {_why isEqualTo _a1}) exitWith { _t };
        ["imp.err.why", _t, _why] call EEM_fnc_tr
    };

    if (_mode == "name") exitWith {
        // What to call the file: its title, else the session it came from, else the file itself. An
        // export of an untitled session has an empty title, and "Importing ..." named nothing.
        private _info = _a1;
        if (!(_info isEqualType createHashMap)) then { _info = createHashMap; };
        private _n = [_info getOrDefault ["title", ""], 48] call EEM_fnc_netText;
        if ((trim _n) == "") then { _n = [_info getOrDefault ["session", ""], 64] call EEM_fnc_netText; };
        if ((trim _n) == "") then {
            private _p = _info getOrDefault ["path", ""];
            if (!(_p isEqualType "")) then { _p = ""; };
            _p = _p splitString "\/";
            if ((count _p) > 0) then { _n = [_p select ((count _p) - 1), 64] call EEM_fnc_netText; };
        };
        if ((trim _n) == "") then { _n = "?"; };
        _n
    };

    if (_mode == "dropped") exitWith {
        // {ops, branches} the server left out (work on branches deleted before the export), "" none.
        private _d = _a1;
        if (!(_d isEqualType createHashMap)) exitWith { "" };
        private _n = _d getOrDefault ["ops", 0];
        private _b = _d getOrDefault ["branches", []];
        if (!(_n isEqualType 0) || {_n <= 0}) exitWith { "" };
        if (!(_b isEqualType [])) then { _b = []; };
        _b = (_b select { _x isEqualType "" }) apply { [_x, 40] call EEM_fnc_netText };
        " " + (["imp.dropped", _n, (_b select [0, 4]) joinString ", "] call EEM_fnc_tr)
    };

    if (_mode == "moves") exitWith {
        // The terrain a replace with this file would move the session to, "" when it stays. The
        // session's terrain is this Eden's, except for a detached member.
        private _fw = _a1 getOrDefault ["world", ""];
        private _sw = worldName;
        if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) then { _sw = missionNamespace getVariable ["EEM_detachedWorld", worldName]; };
        if (!(_fw isEqualType "")) then { _fw = ""; };
        if ((_fw == "") || {(toLower _fw) == (toLower _sw)}) exitWith { "" };
        _fw
    };

    if (_mode == "plan") exitWith {
        // Pure: what to say before an import, and whether "Import and open" can run.
        private _info = _a1;
        if (!(_info isEqualType createHashMap)) then { _info = createHashMap; };
        private _fw = _info getOrDefault ["world", ""];
        if (!(_fw isEqualType "")) then { _fw = ""; };
        private _replace = (_a3 > 0) || {_a4 isEqualTo true};
        private _other = (_fw != "") && {(toLower _fw) != (toLower _a2)};
        private _missingT = _other && {!(_a5 isEqualTo true)};
        if (_replace) then { _lines pushBack (["imp.warn.replace"] call EEM_fnc_tr); };
        if (_other && {!_missingT}) then { _lines pushBack (["imp.warn.terrain", _fw, _a2] call EEM_fnc_tr); };
        if (_missingT) then { _lines pushBack (["imp.warn.terrainMissing", _fw] call EEM_fnc_tr); };
        if ((_a6 isEqualType []) && {(count _a6) > 0}) then { _lines pushBack (["imp.warn.mods", (_a6 select [0, 6]) joinString ", "] call EEM_fnc_tr); };
        createHashMapFromArray [["lines", _lines], ["canOpen", !_missingT], ["replace", _replace], ["otherTerrain", _other]]
    };

    if (_mode == "mods") exitWith {
        // A mod is missing when the class the file uses from it is not in this game's config, or
        // (session.requiredMods, when the archive carries them) when no loaded mod has that name.
        private _info = _a1;
        private _miss = [];
        if (!(_info isEqualType createHashMap)) exitWith { _miss };
        private _loaded = (getLoadedModsInfo apply { toLower (_x select 1) }) + (getLoadedModsInfo apply { toLower (_x select 0) });
        private _nm = "";
        private _cls = "";
        {
            if (_x isEqualType createHashMap) then {
                _nm = _x getOrDefault ["mod", ""];
                _cls = _x getOrDefault ["class", ""];
                if ((_nm isEqualType "") && {_nm != ""} && {_cls isEqualType ""} && {_cls != ""} && {!(isClass (configFile >> "CfgVehicles" >> _cls))} && {!(isClass (configFile >> "CfgMarkers" >> _cls))}) then { _miss pushBackUnique _nm; };
            };
        } forEach (_info getOrDefault ["mods", []]);
        {
            if ((_x isEqualType "") && {_x != ""}) then {
                _nm = toLower _x;
                if ((_nm select [0, 1]) == "@") then { _nm = _nm select [1]; };
                if (({(_x == _nm) || {_x == ("@" + _nm)}} count _loaded) == 0) then { _miss pushBackUnique _x; };
            };
        } forEach (_info getOrDefault ["required", []]);
        _miss
    };

    if (_mode == "sock") exitWith {
        // The socket path needs the server this game talks to right now to have said it speaks it:
        // the features come with session.state, so they are known once a session on that server
        // was joined (fn_onSessionState keeps the address they came from).
        private _fts = missionNamespace getVariable ["EEM_serverFeatures", []];
        private _fu = missionNamespace getVariable ["EEM_serverFeaturesUrl", ""];
        (_fts isEqualType []) && {"sessionImport" in _fts} && {_fu isEqualTo (uiNamespace getVariable ["EEM_connUrl", ""])} && {(missionNamespace getVariable ["EEM_wsUp", false]) isEqualTo true} && {(missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true}
    };

    if (_mode == "vis") exitWith {
        if (!((_st getOrDefault ["stage", ""]) isEqualTo "ready")) exitWith { diag_log "[EEM] sessImport: visibility changed with no file ready, ignored"; false };
        private _v = ["public", "private"] select ((_st getOrDefault ["vis", "private"]) isEqualTo "public");
        _st set ["vis", _v];
        uiNamespace setVariable ["EEM_imp", _st];
        diag_log text format ["[EEM] sessImport: the new session will be %1", _v];
        true
    };

    if (_mode == "swapAsk") exitWith {
        // "Replace this session": the host's (or an admin's) and through the socket only. The
        // question names what goes and where it goes, then fn_dockAct's confirmYes runs impSwapGo.
        private _sid = call EEM_fnc_actSid;
        if (!((_st getOrDefault ["stage", ""]) isEqualTo "ready")) exitWith { [(["imp.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: replace before a file was looked at"; false };
        if (_sid == "") exitWith { [(["act.notInSession"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: replace outside a session"; false };
        private _isHost = ((missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid) || {(missionNamespace getVariable ["EEM_myRole", ""]) in ["host", "admin"]};
        if (!_isHost) exitWith { [(["imp.err.not-host"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: replace refused here, neither host nor admin (the server checks it too)"; false };
        if (!(["sock"] call EEM_fnc_sessImport)) exitWith { [(["imp.err.swapNeedsServer"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: replace refused, the server does not take a session file over the socket"; false };
        private _ttl = missionNamespace getVariable ["EEM_sessionTitle", ""];
        if (!(_ttl isEqualType "") || {_ttl == ""}) then { _ttl = _sid; };
        private _info = _st getOrDefault ["info", createHashMap];
        private _ft = ["name", _info] call EEM_fnc_sessImport;
        // Another terrain moves the whole session: said by name, and only where the server can.
        private _mv = ["moves", _info] call EEM_fnc_sessImport;
        if ((_mv != "") && {!("importWorld" in (missionNamespace getVariable ["EEM_serverFeatures", []]))}) exitWith {
            [(["imp.err.world-mismatch"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: replace refused here, the file is on %1 and this server cannot move a session", _mv];
            false
        };
        _st set ["moves", _mv];
        uiNamespace setVariable ["EEM_imp", _st];
        if (_mv != "") exitWith { [(["imp.swapConfirmMove", _ttl, _ft, _mv] call EEM_fnc_tr), "impSwapGo", _sid] call EEM_fnc_dockConfirm };
        [(["imp.swapConfirm", _ttl, _ft] call EEM_fnc_tr), "impSwapGo", _sid] call EEM_fnc_dockConfirm
    };

    if (_mode == "inspected") exitWith {
        // session.import.inspect: the server has the whole file and checked it. Commit what the
        // player pressed. Arriving with no upload of ours running, it is someone else's business.
        private _m = _a1;
        if (!(_m isEqualType createHashMap)) exitWith { diag_log "[EEM] sessImport: inspect frame without a body, ignored"; false };
        if (!((_st getOrDefault ["stage", ""]) isEqualTo "running") || {!((_st getOrDefault ["via", ""]) isEqualTo "socket")}) exitWith { diag_log "[EEM] sessImport: inspect frame with no upload of ours running, ignored"; false };
        if (!((_m getOrDefault ["ok", false]) isEqualTo true)) exitWith {
            private _e = _m getOrDefault ["error", "not-session"];
            if (!(_e isEqualType "")) then { _e = "not-session"; };
            uiNamespace setVariable ["EEM_imp", nil];
            [(["errSay", _e, _m getOrDefault ["message", ""]] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: the server refused the file (%1): %2", _e, [_m getOrDefault ["message", ""], 200] call EEM_fnc_netText];
            false
        };
        // The server's reading of requiredMods is the one the import will carry: names this game
        // lacks are said once more, now, before the commit (the panel said the local reading).
        private _info = _st getOrDefault ["info", createHashMap];
        private _rq = [];
        { if ((_x isEqualType createHashMap) && {(_x getOrDefault ["name", ""]) isEqualType ""}) then { _rq pushBackUnique (_x getOrDefault ["name", ""]); }; if (_x isEqualType "") then { _rq pushBackUnique _x; }; } forEach (_m getOrDefault ["requiredMods", []]);
        _rq = _rq select { _x != "" };
        private _was = ["mods", _info] call EEM_fnc_sessImport;
        _info set ["required", _rq];
        private _now = ["mods", _info] call EEM_fnc_sessImport;
        private _new = _now - _was;
        if ((count _new) > 0) then { [(["imp.warn.mods", (_new select [0, 6]) joinString ", "] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
        private _how = _st getOrDefault ["how", "new"];
        private _c = createHashMapFromArray [["v", 1], ["kind", "session.import"], ["action", "commit"]];
        if (_how == "replace") then {
            _c set ["mode", "replace"];
            _c set ["replace", true];
            // Only what the confirmation said out loud (swapAsk): without it the server refuses.
            if ((_st getOrDefault ["moves", ""]) isNotEqualTo "") then { _c set ["changeWorld", true]; };
        } else {
            _c set ["mode", "new"];
            _c set ["visibility", _st getOrDefault ["vis", "private"]];
        };
        ["EEM", "send", [([_c] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
        diag_log text format ["[EEM] sessImport: the server checked the file (%1 entities, %2 required mod(s), %3 missing here), commit %4 sent", _m getOrDefault ["entities", "?"], count _rq, count _now, _how];
        true
    };

    if (_mode == "acked") exitWith {
        // session.import.ack that reached SQF. The extension keeps the acks of a running upload;
        // what gets here is the refusal of a one-chunk upload (its only answer) or the ack of a
        // cancel. A refusal during our upload closes it with its reason; anything else is logged.
        private _m = _a1;
        if (!(_m isEqualType createHashMap)) exitWith { diag_log "[EEM] sessImport: ack frame without a body, ignored"; false };
        if (((_m getOrDefault ["ok", false]) isEqualTo true) || {!((_st getOrDefault ["stage", ""]) isEqualTo "running")} || {!((_st getOrDefault ["via", ""]) isEqualTo "socket")}) exitWith {
            diag_log text format ["[EEM] sessImport: import ack (ok %1) with nothing of ours to close", _m getOrDefault ["ok", false]];
            false
        };
        private _e = _m getOrDefault ["error", "refused"];
        if (!(_e isEqualType "")) then { _e = "refused"; };
        uiNamespace setVariable ["EEM_imp", nil];
        [(["errSay", _e, _m getOrDefault ["message", ""]] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
        diag_log text format ["[EEM] sessImport: the server refused the upload (%1)", _e];
        false
    };

    if (_mode == "imported") exitWith {
        // session.imported: the end of a socket import, success or the reason it was refused.
        private _m = _a1;
        if (!(_m isEqualType createHashMap)) exitWith { diag_log "[EEM] sessImport: imported frame without a body, ignored"; false };
        if (!((_st getOrDefault ["stage", ""]) isEqualTo "running") || {!((_st getOrDefault ["via", ""]) isEqualTo "socket")}) exitWith { diag_log "[EEM] sessImport: imported frame with no import of ours running, ignored"; false };
        private _how = _st getOrDefault ["how", "new"];
        if (!((_m getOrDefault ["ok", false]) isEqualTo true)) exitWith {
            private _e = _m getOrDefault ["error", "bad-answer"];
            if (!(_e isEqualType "")) then { _e = "bad-answer"; };
            // The server keeps the staged copy after a refusal; nothing here would use it again.
            ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "session.import"], ["action", "cancel"]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
            uiNamespace setVariable ["EEM_imp", nil];
            [(["errSay", _e, _m getOrDefault ["message", ""]] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: commit %1 refused (%2): %3", _how, _e, [_m getOrDefault ["message", ""], 200] call EEM_fnc_netText];
            false
        };
        private _sid = _m getOrDefault ["sessionId", ""];
        if (!(_sid isEqualType "")) then { _sid = ""; };
        // Whoever joins first with this token hosts the new session (fn_joinMsg sends it).
        private _ct = _m getOrDefault ["creatorToken", ""];
        if ((_ct isEqualType "") && {_ct != ""} && {_sid != ""}) then { ["set", _sid, _ct] call EEM_fnc_creatorToken; };
        if (_how == "replace") exitWith {
            uiNamespace setVariable ["EEM_imp", nil];
            // The server sends resync.required to everyone in the session, this game included.
            private _nt = _m getOrDefault ["title", ""];
            if (!(_nt isEqualType "") || {_nt == ""}) then { _nt = _sid; };
            private _dn = ["imp.doneSwap", _nt] call EEM_fnc_tr;
            // The question about the terrain comes to this game too, as to everyone (mission.replaced).
            if ((_m getOrDefault ["worldChanged", false]) isEqualTo true) then { _dn = ["imp.doneSwapMove", _nt, _m getOrDefault ["world", "?"]] call EEM_fnc_tr; };
            [_dn + (["dropped", _m getOrDefault ["dropped", ""]] call EEM_fnc_sessImport)] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: %1 replaced, its old content is in the server's trash", _sid];
            ["info", "session", "replaced", ["sid", _sid]] call EEM_fnc_log;
            true
        };
        ["finish", _how, _m, _st getOrDefault ["info", createHashMap], _st getOrDefault ["plan", createHashMap]] call EEM_fnc_sessImport
    };

    if (_mode == "cancel") exitWith {
        if (((_st getOrDefault ["via", ""]) isEqualTo "socket") && {["sock"] call EEM_fnc_sessImport}) then { ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "session.import"], ["action", "cancel"]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall; };
        uiNamespace setVariable ["EEM_imp", nil];
        diag_log "[EEM] sessImport: closed";
        true
    };

    if (_mode == "begin") exitWith {
        _res = "EEM" callExtension ["import.list", []];
        if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
        if (!(_out isEqualType "") || {_out == ""}) exitWith {
            [(["imp.err.no-extension"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
            diag_log "[EEM] sessImport: import.list gave nothing (extension not loaded or older than 0.7.0)";
            false
        };
        _j = [_out] call EEM_fnc_jsonParse;
        if (isNil "_j") then { _j = []; };
        if (!(_j isEqualType [])) then { _j = []; };
        _j = _j select { _x isEqualType createHashMap };
        uiNamespace setVariable ["EEM_imp", createHashMapFromArray [["stage", "pick"], ["files", _j]]];
        // The list lives on the Work page: show it, whether the button or the command line asked.
        if (is3DEN) then { [2] call EEM_fnc_dockTab; };
        diag_log text format ["[EEM] sessImport: %1 file(s) in the exports folder", count _j];
        if ((count _j) == 0) then { [(["imp.none"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
        true
    };

    if (_mode == "open") exitWith {
        if (!(_a1 isEqualType "") || {(trim _a1) == ""}) exitWith { [(["imp.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: open without a file"; false };
        _res = "EEM" callExtension ["import.inspect", [trim _a1]];
        if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
        if (!(_out isEqualType "") || {_out == ""}) exitWith { [(["imp.err.no-extension"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: import.inspect gave nothing"; false };
        _j = [_out] call EEM_fnc_jsonParse;
        if (isNil "_j") then { _j = createHashMap; };
        if (!(_j isEqualType createHashMap)) then { _j = createHashMap; };
        if (!((_j getOrDefault ["ok", false]) isEqualTo true)) exitWith {
            private _e = _j getOrDefault ["error", "not-session"];
            if (!(_e in ["bad-path", "no-file", "not-session", "version", "too-large", "read-failed"])) then { _e = "not-session"; };
            [(["errText", _e] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: the file was refused (%1)", _e];
            false
        };
        ["show", _j] call EEM_fnc_sessImport
    };

    if (_mode == "show") exitWith {
        // The inspected file: what it holds, then what the import would do here.
        private _info = _a1;
        private _cnt = 0;
        isNil { { _cnt = _cnt + (count _x); } forEach all3DENEntities; };
        private _fw = _info getOrDefault ["world", ""];
        private _have = true;
        if ((_fw isEqualType "") && {_fw != ""}) then { _have = ([_fw] call EEM_fnc_intentWorld) select 0; };
        private _miss = ["mods", _info] call EEM_fnc_sessImport;
        private _plan = ["plan", _info, worldName, _cnt, (call EEM_fnc_actSid) != "", _have isEqualTo true, _miss] call EEM_fnc_sessImport;
        private _ent = _info getOrDefault ["entities", -1];
        if (!(_ent isEqualType 0) || {_ent < 0}) then { _ent = "?"; };
        private _ttl = ["name", _info] call EEM_fnc_sessImport;
        private _at = _info getOrDefault ["exportedAt", ""];
        if (!(_at isEqualType "") || {(count _at) < 16}) then { _at = "?"; } else { _at = ((_at select [0, 10]) + " " + (_at select [11, 5]) + " UTC"); };
        private _kb = _info getOrDefault ["bytes", 0];
        if (!(_kb isEqualType 0)) then { _kb = 0; };
        // The warnings first: if a long title or a narrow dock wraps the text past its lines, the
        // date is what gets cut, not a warning. The tooltip holds the whole text.
        _lines = (_plan get "lines") + [(["imp.info", _ttl, [_fw, "?"] select (_fw isEqualTo ""), format ["%1 KB", round (_kb / 1024)]] call EEM_fnc_tr), (["imp.info2", _ent, _info getOrDefault ["versions", 0], _info getOrDefault ["branches", 1], _at] call EEM_fnc_tr)];
        // Public or Private starts on the file's choice (an older file says nothing: Private).
        private _fv = _info getOrDefault ["visibility", ""];
        _st set ["vis", ["private", "public"] select (_fv isEqualTo "public")];
        _st set ["stage", "ready"];
        _st set ["info", _info];
        _st set ["plan", _plan];
        _st set ["text", _lines joinString (toString [10])];
        uiNamespace setVariable ["EEM_imp", _st];
        diag_log text format ["[EEM] sessImport: file of %1 on %2, %3 entities; replace %4, other terrain %5, can open %6, %7 mod(s) missing", _info getOrDefault ["session", "?"], _fw, _ent, _plan get "replace", _plan get "otherTerrain", _plan get "canOpen", count _miss];
        true
    };

    if (_mode == "go") exitWith {
        if (!((_st getOrDefault ["stage", ""]) isEqualTo "ready")) exitWith { [(["imp.pick"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: go before a file was looked at"; false };
        private _info = _st getOrDefault ["info", createHashMap];
        private _plan = _st getOrDefault ["plan", createHashMap];
        if ((_a1 == "open") && {!((_plan getOrDefault ["canOpen", false]) isEqualTo true)}) exitWith { [(["imp.warn.terrainMissing", _info getOrDefault ["world", "?"]] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: open refused, the terrain is not installed"; false };
        private _sock = ["sock"] call EEM_fnc_sessImport;
        if ((_a1 == "replace") && {!_sock}) exitWith { [(["imp.err.swapNeedsServer"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: replace refused, no socket path"; false };
        if (_sock) then {
            _res = "EEM" callExtension ["import.put", [_info getOrDefault ["path", ""]]];
            if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
            if (!(_out isEqualType "")) then { _out = ""; };
            // An extension older than 0.7.0 does not know import.put: the old way still works for a
            // new session on this PC's server; a replace has no old way.
            if (_out == "") then { _sock = false; diag_log "[EEM] sessImport: import.put gave nothing (extension older than this addon), back to the local import"; };
        };
        if ((_a1 == "replace") && {!_sock}) exitWith { [(["imp.err.swapNeedsServer"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: replace refused, the extension cannot send the file over the socket"; false };
        if (_sock) exitWith {
            if ((_out select [0, 6]) == "error:") exitWith {
                [(["errText", _out select [6]] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
                diag_log text format ["[EEM] sessImport: import.put refused (%1)", _out select [6]];
                false
            };
            // One reading of the clock for both: the watcher knows its job by this value.
            private _t0 = diag_tickTime;
            _st set ["stage", "running"];
            _st set ["how", _a1];
            _st set ["via", "socket"];
            _st set ["at", _t0];
            uiNamespace setVariable ["EEM_imp", _st];
            [(["imp.running", ["name", _info] call EEM_fnc_sessImport] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: uploading through the socket (%1), %2", _a1, _out];
            // The extension says when the last chunk is out; the rest comes as frames (inspected,
            // imported). A job that never ends is closed here after two minutes, with a line.
            [_t0] spawn {
                params ["_t0"];
                private _r = [];
                private _s = "";
                private _end = false;
                while { (!_end) && {(diag_tickTime - _t0) < 120} } do {
                    uiSleep 0.5;
                    _r = "EEM" callExtension ["import.status", []];
                    _s = "";
                    if ((_r isEqualType []) && {(count _r) > 0}) then { _s = _r select 0; };
                    if (!(_s isEqualType "")) then { _s = ""; };
                    if (((_s select [0, 5]) == "sent|") || {(_s select [0, 6]) == "error:"}) then { _end = true; };
                };
                private _im = uiNamespace getVariable ["EEM_imp", createHashMap];
                if (!(_im isEqualType createHashMap) || {!((_im getOrDefault ["at", -1]) isEqualTo _t0)}) exitWith { diag_log "[EEM] sessImport: upload watcher ends, the import was closed meanwhile"; };
                if ((_s select [0, 6]) == "error:") exitWith {
                    uiNamespace setVariable ["EEM_imp", nil];
                    [(["errText", _s select [6]] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
                    diag_log text format ["[EEM] sessImport: upload failed (%1)", _s select [6]];
                };
                if (!_end) exitWith {
                    uiNamespace setVariable ["EEM_imp", nil];
                    [(["imp.timeout"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
                    diag_log "[EEM] sessImport: the upload did not end within 120 s";
                };
                // Sent: the server's two answers follow within seconds, or never (socket lost).
                private _t1 = diag_tickTime;
                waitUntil { uiSleep 0.5; private _x2 = uiNamespace getVariable ["EEM_imp", createHashMap]; !(_x2 isEqualType createHashMap) || {!((_x2 getOrDefault ["at", -1]) isEqualTo _t0)} || {(diag_tickTime - _t1) > 60} };
                _im = uiNamespace getVariable ["EEM_imp", createHashMap];
                if ((_im isEqualType createHashMap) && {(_im getOrDefault ["at", -1]) isEqualTo _t0}) then {
                    uiNamespace setVariable ["EEM_imp", nil];
                    [(["imp.timeout"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
                    diag_log "[EEM] sessImport: the server did not answer within 60 s of the upload";
                } else {
                    diag_log "[EEM] sessImport: upload watcher done";
                };
            };
            true
        };
        _res = "EEM" callExtension ["import.start", [_info getOrDefault ["path", ""]]];
        if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
        if (!(_out isEqualType "")) then { _out = ""; };
        if (_out == "") exitWith { [(["imp.err.no-extension"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; diag_log "[EEM] sessImport: import.start gave nothing"; false };
        if ((_out select [0, 6]) == "error:") exitWith {
            private _e = _out select [6];
            [(["errText", _e] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: import.start refused (%1)", _e];
            false
        };
        _st set ["stage", "running"];
        uiNamespace setVariable ["EEM_imp", _st];
        [(["imp.running", ["name", _info] call EEM_fnc_sessImport] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        diag_log text format ["[EEM] sessImport: import started (%1)", _a1];
        [_a1, _info, _plan] spawn {
            params ["_how", "_info", "_plan"];
            private _t = diag_tickTime;
            private _r = [];
            private _s = "";
            private _end = false;
            while { (!_end) && {(diag_tickTime - _t) < 90} } do {
                uiSleep 0.5;
                _r = "EEM" callExtension ["import.status", []];
                _s = "";
                if ((_r isEqualType []) && {(count _r) > 0}) then { _s = _r select 0; };
                if (!(_s isEqualType "")) then { _s = ""; };
                if (((_s select [0, 5]) == "done|") || {(_s select [0, 6]) == "error:"}) then { _end = true; };
            };
            if (!_end) exitWith {
                uiNamespace setVariable ["EEM_imp", nil];
                [(["imp.timeout"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
                diag_log "[EEM] sessImport: no answer within 90 s";
            };
            ["done", _how, _s, _info, _plan] call EEM_fnc_sessImport;
        };
        true
    };

    if (_mode == "done") exitWith {
        // [ "done", how, status, info, plan ]: the server's answer; on success open it or stay.
        private _how = _a1;
        private _s = _a2;
        private _info = _a3;
        private _plan = _a4;
        if (!(_info isEqualType createHashMap)) then { _info = createHashMap; };
        if (!(_plan isEqualType createHashMap)) then { _plan = createHashMap; };
        uiNamespace setVariable ["EEM_imp", nil];
        if ((_s select [0, 6]) == "error:") exitWith {
            [(["errText", _s select [6]] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: failed (%1)", _s select [6]];
            false
        };
        _j = [_s select [5]] call EEM_fnc_jsonParse;
        if (isNil "_j") then { _j = createHashMap; };
        if (!(_j isEqualType createHashMap)) then { _j = createHashMap; };
        ["finish", _how, _j, _info, _plan] call EEM_fnc_sessImport
    };

    if (_mode == "finish") exitWith {
        // [ "finish", how, answer, info, plan ]: both paths end here with the server's answer.
        private _how = _a1;
        _j = _a2;
        private _info = _a3;
        private _plan = _a4;
        if (!(_j isEqualType createHashMap)) then { _j = createHashMap; };
        if (!(_info isEqualType createHashMap)) then { _info = createHashMap; };
        if (!(_plan isEqualType createHashMap)) then { _plan = createHashMap; };
        uiNamespace setVariable ["EEM_imp", nil];
        private _sid = _j getOrDefault ["sessionId", ""];
        private _code = _j getOrDefault ["code", ""];
        private _ttl = _j getOrDefault ["title", ""];
        if (!((_j getOrDefault ["ok", false]) isEqualTo true) || {!(_sid isEqualType "")} || {_sid == ""}) exitWith {
            private _e = _j getOrDefault ["error", "bad-answer"];
            if (!(_e isEqualType "")) then { _e = "bad-answer"; };
            [(["errSay", _e, _j getOrDefault ["message", ""]] call EEM_fnc_sessImport), 2] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] sessImport: the server refused the file (%1)", _e];
            false
        };
        if (!(_code isEqualType "")) then { _code = ""; };
        // A session without a title is named by its id, never by nothing.
        if (!(_ttl isEqualType "") || {_ttl == ""}) then { _ttl = _sid; };
        private _drop = ["dropped", _j getOrDefault ["dropped", ""]] call EEM_fnc_sessImport;
        diag_log text format ["[EEM] sessImport: imported as %1 (%2)", _sid, _how];
        ["info", "session", "imported", ["sid", _sid, "how", _how]] call EEM_fnc_log;
        if (_how == "new") exitWith {
            if (_code != "") then { copyToClipboard _code; };
            [(["imp.doneNew", _ttl, _code] call EEM_fnc_tr) + _drop] call EEM_fnc_dockNote;
            ["sessions"] call EEM_fnc_dockQuery;
            true
        };
        // Open it here. An empty scene on the right terrain, no session: join directly. Otherwise
        // Eden is reopened on the file's terrain (a fresh scene, the old one left as it was saved)
        // and the join runs on the way back: the launch-intent path of fn_worldSwitch, already
        // confirmed by the player's press on Import and open.
        private _fw = _info getOrDefault ["world", worldName];
        if (!(_fw isEqualType "") || {_fw == ""}) then { _fw = worldName; };
        if (!((_plan getOrDefault ["replace", true]) isEqualTo true) && {!((_plan getOrDefault ["otherTerrain", true]) isEqualTo true)}) exitWith {
            [(["imp.doneOpen", _ttl] call EEM_fnc_tr) + _drop] call EEM_fnc_dockNote;
            [createHashMapFromArray [["sessionId", _sid], ["code", _code]]] call EEM_fnc_actLobbyJoin;
            true
        };
        if ((call EEM_fnc_actSid) != "") then { [] call EEM_fnc_actLobbyLeave; };
        // After the leave (it resets the session state): what fn_worldSwitch joins on the way back.
        // Detached state belonged to the session just left; worldSwitch would follow its terrain.
        missionNamespace setVariable ["EEM_detached", false];
        missionNamespace setVariable ["EEM_lastJoin", createHashMapFromArray [["sid", _sid], ["code", _code], ["password", ""]]];
        missionNamespace setVariable ["EEM_worldRefusal", createHashMapFromArray [["world", _fw]]];
        [(["imp.doneOpenSwitch", _ttl, _fw] call EEM_fnc_tr) + _drop] call EEM_fnc_dockNote;
        [true] call EEM_fnc_worldSwitch
    };

    diag_log text format ["[EEM] sessImport: unknown mode %1, nothing done", _mode];
    false
