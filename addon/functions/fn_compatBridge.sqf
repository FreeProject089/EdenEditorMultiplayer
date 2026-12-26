    // Bridge transport: a mod's own state (tier 3) travels as mission attributes of the section
    // "EEMCompat", which is no Cfg3DEN >> Mission class, so a client before 0.7 refuses it
    // (fn_attrAllowed) and the server keeps it like any mission attribute: snapshots, late joins,
    // branches and merges carry it. Keys: "<base>|h" the header, "<base>|<i>" the chunks, with
    // <base> the target addon in lower case and "_" written "-" (the server's code-word check
    // splits names at "_"). Header: [1, hashOfAll, chunkCount, length, [hashOfChunk, ...]].
    // Data: "s" + string, or "a" + str of an array (read back with parseSimpleArray, never compiled).
    // An import may receive "" (or []): the session version in use holds no state for the mod (a
    // branch or a version from before its first save), so the mod's state here is cleared.
    //   ["tick"] call EEM_fnc_compatBridge                 (frame pump, paced inside)
    //   ["recv", key, value] call EEM_fnc_compatBridge     (a remote EEMCompat attribute)
    //   ["drop", key] call EEM_fnc_compatBridge            (that attribute was removed: a version without it)
    //   ["base", target] call EEM_fnc_compatBridge         -> key base of a target
    //   ["state"] call EEM_fnc_compatBridge                -> HashMap target -> status text
    // Keyed bridge (sheet bridgeKeyed = 1): one attribute per key, "<base>|k|<key>" with "_" written
    // "-", value "a" + str [value] or "" for a removed key. The session keeps the last write of each
    // key, so two members changing different keys both win. Export returns [[key, value], ...]; an
    // entry [key, value, "hold"] is a key this PC cannot share (code while code sync is off, a value
    // the mod refused here): it is neither sent nor removed. Import receives [[[key, value] or
    // [key], ...]] ([key] alone: removed) and returns "ok", "busy" or a reason.
    params [["_mode", "", [""]], ["_a1", ""], ["_a2", ""]];
    private _st = missionNamespace getVariable ["EEM_compatBridgeSt", nil];
    if (isNil "_st") then { _st = createHashMap; missionNamespace setVariable ["EEM_compatBridgeSt", _st]; };
    private _baseOf = { ((toLower _this) splitString "_") joinString "-" };
    // 6000 characters a chunk: a chunk travels as a JSON string inside a server frame, and every
    // frame is decoded in SQF. 18000 was the old size (two-PC run of 2026-12-14: none of them
    // decoded, see fn_jpString). Receivers accept at most 60 chunks (older clients included), so a
    // state past 360000 characters uses bigger chunks rather than more of them (_send).
    private _chunk = 6000;
    // Targets this connection has seen a shared state for, per session: kept outside the transfer
    // state, which fn_resetSessionState clears on every snapshot restore (branch switch, version).
    private _seen = missionNamespace getVariable ["EEM_compatBridgeSeen", nil];
    if (isNil "_seen") then { _seen = createHashMap; missionNamespace setVariable ["EEM_compatBridgeSeen", _seen]; };
    private _seenKey = { (missionNamespace getVariable ["EEM_sessionId", ""]) + "|" + (toLower _this) };
    if (_mode == "base") exitWith { _a1 call _baseOf };
    if (_mode == "state") exitWith {
        private _o = createHashMap;
        { _o set [_x, (_y getOrDefault ["status", ""])]; } forEach _st;
        _o
    };
    private _kOk = { (_this isEqualType "") && {(count _this) > 0} && {(count _this) <= 80} && {(({!((_x >= 48 && {_x <= 57}) || {(_x >= 97 && {_x <= 122})} || {_x == 95})} count (toArray (toLower _this))) == 0)} };
    private _kEnc = { toString ((toArray (toLower _this)) apply { [_x, 45] select (_x == 95) }) };
    private _kDec = { toString ((toArray _this) apply { [_x, 95] select (_x == 45) }) };
    // A keyed value: "" (removed) or "a" + str [value], plain data that reads back as one element.
    private _kVal = { (_this isEqualType "") && {(count _this) <= 20000} && {(_this == "") || {((_this select [0, 2]) == "a[") && {(count (parseSimpleArray (_this select [1]))) == 1}}} };
    private _kInit = { { if (!(_x in _this)) then { _this set [_x, createHashMap]; }; } forEach ["kShared", "kBase", "kInbox"]; };
    private _sheets = [] call EEM_fnc_compatScan;
    private _rows = [];
    {
        if ((_y get "bridgeExport") != "") then { _rows pushBack _y; };
    } forEach _sheets;

    // Export, serialise and import through the functions the sheet names.
    // -> [ok, serialised]. ok false: the export was refused or is unavailable (policy, function
    // missing, not plain data), which is not the same as "nothing": the tick then does nothing.
    // An empty state serialises to "" and is never sent (clearing a mod's state does not travel).
    private _export = {
        private _r = _this;
        private _t = _r get "target";
        private _v = "";
        private _ok = true;
        private _c = [_t, (_r get "bridgeExport"), [], "bridge export"] call EEM_fnc_compatCall;
        if ((_c select 0) isEqualTo true) then { _v = _c select 1; } else { _ok = false; };
        if (isNil "_v") then { _v = ""; };
        private _ser = "";
        if (_v isEqualType "") then { if (_v != "") then { _ser = "s" + _v; }; };
        if (_v isEqualType []) then {
            private _txt = str _v;
            if ((parseSimpleArray _txt) isEqualTo _v) then { _ser = "a" + _txt; } else {
                _ok = false;
                diag_log text format ["[EEM] compatBridge %1: export is not plain data (numbers, strings, booleans, arrays), not sent", _t];
            };
        };
        if (!((_v isEqualType "") || {_v isEqualType []})) then { _ok = false; };
        [_ok, _ser]
    };
    private _import = {
        params ["_r", "_ser"];
        private _t = _r get "target";
        private _kind = _ser select [0, 1];
        private _body = _ser select [1];
        private _v = nil;
        if (_kind == "s") then { _v = _body; };
        if (_kind == "a") then { _v = parseSimpleArray _body; };
        if (isNil "_v") exitWith { diag_log text format ["[EEM] compatBridge %1 import REFUSED: data is neither a string nor a plain array", _t]; "bad data" };
        private _c = [_t, (_r get "bridgeImport"), [_v], "bridge import"] call EEM_fnc_compatCall;
        if (((_c select 0) isEqualTo true) && {((_c select 1) isEqualTo true) || {(_c select 1) isEqualTo "ok"}}) exitWith { "ok" };
        if (((_c select 0) isEqualTo true) && {(_c select 1) isEqualTo "busy"}) exitWith { "busy" };
        if (((_c select 0) isEqualTo true) && {(_c select 1) isEqualType ""}) exitWith { _c select 1 };
        "refused"
    };
    private _send = {
        params ["_r", "_ser", "_s"];
        private _t = _r get "target";
        private _base = _t call _baseOf;
        private _cs = _chunk max (ceil ((count _ser) / 60));
        private _n = ceil ((count _ser) / _cs);
        private _hashes = [];
        private _ops = [];
        for "_i" from 0 to (_n - 1) do {
            private _part = _ser select [(_i * _cs), _cs];
            _hashes pushBack (hashValue _part);
            private _op = [["EEMCompat", (_base + "|" + (str _i)), _part]] call EEM_fnc_makeMissionOp;
            _op set ["_noUndo", true];
            _ops pushBack _op;
        };
        private _prevN = _s getOrDefault ["sentN", 0];
        for "_j" from _n to (_prevN - 1) do {
            private _op2 = [["EEMCompat", (_base + "|" + (str _j)), ""]] call EEM_fnc_makeMissionOp;
            _op2 set ["_noUndo", true];
            _ops pushBack _op2;
        };
        private _hop = [["EEMCompat", (_base + "|h"), [1, (hashValue _ser), _n, (count _ser), _hashes]]] call EEM_fnc_makeMissionOp;
        _hop set ["_noUndo", true];
        _ops pushBack _hop;
        private _batch = call EEM_fnc_newOpId;
        { _x set ["batch", _batch]; [_x] call EEM_fnc_sendOp; } forEach _ops;
        _s set ["sentN", _n];
        // What was just sent is now the state this PC reconciles with: an older remote header
        // still held here (a "busy" import waiting) must not be imported over it.
        private _rx = createHashMap;
        for "_k" from 0 to (_n - 1) do { _rx set [_k, (_ser select [(_k * _cs), _cs])]; };
        _s set ["rx", _rx];
        _s set ["hdr", [1, (hashValue _ser), _n, (count _ser), _hashes]];
        _s set ["pending", false];
        _s set ["sentHash", (hashValue _ser)];
        _seen set [(_t call _seenKey), true];
        diag_log text format ["[EEM] compatBridge %1: sent %2 chars in %3 chunk(s), batch %4", _t, count _ser, _n, _batch];
    };
    // Complete set received: import it unless it is what this PC already holds.
    private _try = {
        params ["_r", "_s"];
        private _t = _r get "target";
        private _h = _s getOrDefault ["hdr", []];
        if ((count _h) < 5) exitWith { false };
        private _rx = _s getOrDefault ["rx", createHashMap];
        private _n = _h select 2;
        private _parts = [];
        private _ok = true;
        for "_i" from 0 to (_n - 1) do {
            private _p = _rx getOrDefault [_i, ""];
            if (!((hashValue _p) isEqualTo ((_h select 4) select _i))) then { _ok = false; };
            _parts pushBack _p;
        };
        if (!_ok) exitWith { false };
        private _all = _parts joinString "";
        if (!((hashValue _all) isEqualTo (_h select 1)) || {!((count _all) == (_h select 3))}) exitWith {
            diag_log text format ["[EEM] compatBridge %1: chunks complete but the whole does not match its header, waiting", _t];
            false
        };
        // "last": hash of the shared state this PC has reconciled with. "localBase": hash of this
        // PC's own export at that moment; the tick sends only when the export moves away from it,
        // so a failed import never turns into sending this PC's older state over the session's.
        if ((_h select 1) isEqualTo (_s getOrDefault ["last", ""])) exitWith { _s set ["status", "in sync"]; false };
        private _loc = _r call _export;
        if ((_s getOrDefault ["adopted", false]) && {(_loc select 0)} && {((_loc select 1) != "")} && {!((hashValue (_loc select 1)) isEqualTo (_s getOrDefault ["localBase", ""]))}) exitWith {
            diag_log text format ["[EEM] compatBridge %1: a remote state arrived while this PC has an unsent change; this PC's state is kept and sent", _t];
            false
        };
        private _res = [_r, _all] call _import;
        if (_res == "busy") exitWith { _s set ["status", "waiting (the mod is busy)"]; _s set ["pending", true]; false };
        _s set ["pending", false];
        _s set ["last", (_h select 1)];
        _s set ["adopted", true];
        private _after = _r call _export;
        _s set ["localBase", (hashValue (_after select 1))];
        if (_res == "ok") then {
            _s set ["status", "in sync"];
            diag_log text format ["[EEM] compatBridge %1: remote state imported (%2 chars)", _t, count _all];
        } else {
            _s set ["status", format ["import failed: %1", _res]];
            diag_log text format ["[EEM] compatBridge %1: import failed (%2); this PC keeps its own state and does not send it until it changes here", _t, _res];
        };
        true
    };

    if (_mode == "recv") exitWith {
        private _key = _a1;
        private _val = _a2;
        if (!(_key isEqualType "")) exitWith { diag_log "[EEM] compatBridge recv REFUSED (key is not a string)"; false };
        private _bar = _key find "|";
        if (_bar < 1) exitWith { diag_log text format ["[EEM] compatBridge recv REFUSED key=%1 (no base|part form)", _key]; false };
        private _base = _key select [0, _bar];
        private _part = _key select [_bar + 1];
        private _row = [];
        { if (((_x get "target") call _baseOf) == _base) then { _row = [_x]; }; } forEach _rows;
        if ((count _row) == 0) exitWith {
            diag_log text format ["[EEM] compatBridge recv SKIP key=%1 (no bridge sheet for it on this PC; the session keeps it)", _key];
            false
        };
        private _r = _row select 0;
        private _t = _r get "target";
        private _s = _st getOrDefault [_t, nil];
        if (isNil "_s") then { _s = createHashMapFromArray [["rx", createHashMap], ["status", "waiting"]]; _st set [_t, _s]; };
        if ((_r getOrDefault ["bridgeKeyed", false]) isEqualTo true) exitWith {
            if ((_part find "k|") != 0) exitWith { diag_log text format ["[EEM] compatBridge %1: key %2 refused (a keyed bridge takes <base>|k|<key>)", _t, _key]; false };
            private _kk = toLower ((_part select [2]) call _kDec);
            if (!(_kk call _kOk)) exitWith { diag_log text format ["[EEM] compatBridge %1: key %2 refused (not a key name)", _t, _key]; false };
            if (!(_val call _kVal)) exitWith { diag_log text format ["[EEM] compatBridge %1: value of %2 refused (not "" or ""a"" + one plain value under 20000 chars)", _t, _kk]; false };
            _s call _kInit;
            if (_val == "") then { (_s get "kShared") deleteAt _kk; } else { (_s get "kShared") set [_kk, _val]; };
            (_s get "kInbox") set [_kk, _val];
            _seen set [(_t call _seenKey), true];
            true
        };
        if (_part == "h") then {
            private _hOk = (_val isEqualType []) && {(count _val) == 5} && {((_val select 1) isEqualType "")} && {((_val select 2) isEqualType 0)} && {((_val select 3) isEqualType 0)} && {((_val select 4) isEqualType [])} && {(count (_val select 4)) == (_val select 2)} && {((_val select 2) >= 0)} && {((_val select 2) <= 60)};
            if (_hOk) then { _s set ["hdr", _val]; _seen set [(_t call _seenKey), true]; } else { diag_log text format ["[EEM] compatBridge %1: header refused (shape)", _t]; };
        } else {
            private _i = parseNumber _part;
            if ((_val isEqualType "") && {(str _i) == _part} && {_i >= 0} && {_i < 60} && {(count _val) <= 20000}) then { (_s get "rx") set [_i, _val]; _s set ["rxAt", diag_tickTime]; } else { diag_log text format ["[EEM] compatBridge %1: chunk %2 refused (shape)", _t, _part]; };
        };
        private _did = [_r, _s] call _try;
        // A header arrives after its own chunks (one sender, one socket, server order). If its chunks
        // no longer match, another member's chunks were stored in between (two saves at once) and
        // the session holds a torn copy. The author of that header sends it again (at most twice).
        if ((_part == "h") && {!_did}) then {
            private _hh = _s getOrDefault ["hdr", []];
            if (((count _hh) == 5) && {((_hh select 1) isEqualTo (_s getOrDefault ["sentHash", ""]))} && {(_s getOrDefault ["resendN", 0]) < 2}) then {
                private _okAll = true;
                for "_k" from 0 to ((_hh select 2) - 1) do { if (!((hashValue ((_s get "rx") getOrDefault [_k, ""])) isEqualTo ((_hh select 4) select _k))) then { _okAll = false; }; };
                if (!_okAll) then {
                    _s set ["resend", true];
                    _s set ["resendN", (_s getOrDefault ["resendN", 0]) + 1];
                    diag_log text format ["[EEM] compatBridge %1: the session's copy of this PC's last send is torn (chunks overwritten in between), sending it again", _t];
                };
            };
        };
        _did
    };

    // A version from before the mod's first save has no such keys. For a keyed bridge that is the
    // removed key; else the set is forgotten and the next look (tick) finds a session that had a
    // state and has none, which clears the mod here. Before this, the removal was skipped and
    // everyone kept the newer terrain under the older mission.
    if (_mode == "drop") exitWith {
        if (!((_a1 isEqualType "") && {(_a1 find "|") >= 1})) exitWith { diag_log "[EEM] compatBridge drop REFUSED (not a base|part key)"; false };
        private _db = _a1 find "|";
        private _dBase = _a1 select [0, _db];
        private _dPart = _a1 select [_db + 1];
        private _dRow = _rows select { ((_x get "target") call _baseOf) == _dBase };
        if ((count _dRow) == 0) exitWith { diag_log text format ["[EEM] compatBridge drop SKIP key=%1 (no bridge sheet for it on this PC)", _a1]; false };
        private _dT = (_dRow select 0) get "target";
        if (((_dRow select 0) getOrDefault ["bridgeKeyed", false]) isEqualTo true) exitWith { ["recv", _a1, ""] call EEM_fnc_compatBridge };
        private _dS = _st getOrDefault [_dT, nil];
        if (isNil "_dS") then { _dS = createHashMapFromArray [["rx", createHashMap], ["status", "waiting"]]; _st set [_dT, _dS]; };
        if (_dPart != "h") exitWith { (_dS getOrDefault ["rx", createHashMap]) deleteAt (parseNumber _dPart); true };
        { _dS set _x; } forEach [["hdr", []], ["adopted", false], ["last", ""], ["pending", false], ["sentN", 0], ["sentHash", ""], ["at", -100]];
        _seen set [(_dT call _seenKey), true];
        missionNamespace setVariable ["EEM_compatBridgeAt", 0];
        diag_log text format ["[EEM] compatBridge %1: the session's version holds no state for it", _dT];
        true
    };

    // One keyed row per tick: adopt the session's keys after a join, apply what arrived, send what
    // changed here. "kShared": the session's keys as received; "kBase": per key, the value this PC
    // last reconciled (sent or applied); "kInbox": received, not applied yet.
    private _kTick = {
        params ["_r", "_s", "_now"];
        private _t = _r get "target";
        _s call _kInit;
        private _ex = [_t, (_r get "bridgeExport"), [], "bridge export"] call EEM_fnc_compatCall;
        private _lst = _ex param [1, false];
        if ((!((_ex select 0) isEqualTo true)) || {!(_lst isEqualType [])}) exitWith { _s set ["status", "export unavailable"]; false };
        private _loc = createHashMap;
        private _hold = createHashMap;
        if (!("kLogged" in _s)) then { _s set ["kLogged", createHashMap]; };
        private _lg = _s get "kLogged";
        {
            if (!((_x isEqualType []) && {(count _x) >= 2} && {(_x select 0) call _kOk})) then {
                if (!("#entry" in _lg)) then { _lg set ["#entry", true]; diag_log text format ["[EEM] compatBridge %1: export entry %2 skipped (not [key, value] with a key of at most 80 letters, digits or _; logged once)", _t, (str _x) select [0, 120]]; };
            } else {
                private _k = toLower (_x select 0);
                if ((_x param [2, ""]) isEqualTo "hold") then { _hold set [_k, true]; } else {
                    // The text is the shared form: plain data whose text reads back to the same text. str
                    // keeps 6 significant digits, so a number travels rounded and every member compares
                    // the same rounded text (no resend of a value that only differs beyond them).
                    private _txt = str [(_x select 1)];
                    if (((count _txt) < 19999) && {(str (parseSimpleArray _txt)) isEqualTo _txt}) then { _loc set [_k, ("a" + _txt)]; } else {
                        _hold set [_k, true];
                        if (!(_k in _lg)) then { _lg set [_k, true]; diag_log text format ["[EEM] compatBridge %1: %2 is not plain data under 20000 chars, kept here (logged once)", _t, _k]; };
                    };
                };
            };
        } forEach _lst;
        if (!(_s getOrDefault ["adopted", false])) then {
            // The session's keys win after a join. A session that had keys on this connection and
            // has none now (a branch or a version from before) clears this PC's; an empty session is
            // seeded only by the host or an admin.
            private _sh = _s get "kShared";
            private _in = _s get "kInbox";
            private _wasSeen = (_t call _seenKey) in _seen;
            private _role = missionNamespace getVariable ["EEM_myRole", ""];
            if (((count _sh) > 0) || {_wasSeen}) then {
                _s set ["kBase", createHashMap];
                { _in set [_x, _y]; } forEach _sh;
                { if (!(_x in _sh) && {!(_x in _hold)}) then { _in set [_x, ""]; }; } forEach _loc;
            } else {
                if ([true, _role] call EEM_fnc_seedAllowed) then { _s set ["kBase", createHashMap]; } else { _s set ["kBase", +_loc]; };
            };
            _s set ["adopted", true];
            _s set ["kAdopting", true];
            diag_log text format ["[EEM] compatBridge %1: keyed state adopted (session %2 key(s), here %3, held %4)", _t, count _sh, count _loc, count _hold];
        };
        private _base = _s get "kBase";
        private _in = _s get "kInbox";
        // Allow init code turned on: the session's keys are offered again, so a value held here as
        // code while it was off is applied now (a change made here and not sent yet still wins).
        private _allowNow = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
        if (_allowNow && {!((_s getOrDefault ["kAllow", true]) isEqualTo true)}) then {
            { if (!(_x in _in)) then { _in set [_x, _y]; }; } forEach (_s get "kShared");
            diag_log text format ["[EEM] compatBridge %1: allow init code on, %2 session key(s) offered again", _t, count (_s get "kShared")];
        };
        _s set ["kAllow", _allowNow];
        private _adopting = (_s getOrDefault ["kAdopting", false]) isEqualTo true;
        _s set ["kAdopting", false];
        // Received keys. A key changed here and not sent yet stays as it is (it is sent below and
        // wins), except while adopting the session's state after a join.
        private _batch = [];
        private _bKeys = [];
        private _done = [];
        {
            private _k = _x;
            private _v = _y;
            private _mine = _loc getOrDefault [_k, ""];
            private _unsent = (!(_k in _hold)) && {!(_mine isEqualTo (_base getOrDefault [_k, ""]))};
            if (_mine isEqualTo _v) then {
                if (_v == "") then { _base deleteAt _k; } else { _base set [_k, _v]; };
                _done pushBack _k;
            } else {
                if (_unsent && {!_adopting}) then { _done pushBack _k; } else {
                    if (_v == "") then { _batch pushBack [_k]; } else { _batch pushBack [_k, ((parseSimpleArray (_v select [1])) param [0, []])]; };
                    _bKeys pushBack [_k, _v];
                };
            };
        } forEach _in;
        { _in deleteAt _x; } forEach _done;
        private _imported = false;
        if ((count _batch) > 0) then {
            private _res = [_t, (_r get "bridgeImport"), [_batch], "bridge import"] call EEM_fnc_compatCall;
            private _rv = _res param [1, ""];
            if (!((_rv isEqualTo "ok") || {_rv isEqualTo true})) then {
                // Not applied (the mod is busy, its function is missing or refused by the policy):
                // the keys stay in the inbox and nothing is sent over them meanwhile.
                if (_adopting) then { _s set ["kAdopting", true]; };
                _s set ["status", ["waiting (the mod is busy)", format ["import: %1", _rv]] select (!(_rv isEqualTo "busy"))];
                if (!((_s getOrDefault ["kWaitLog", ""]) isEqualTo (str _rv))) then { _s set ["kWaitLog", str _rv]; diag_log text format ["[EEM] compatBridge %1: %2 key(s) not applied (%3), kept for the next look", _t, count _bKeys, _rv]; };
                _imported = true;
            } else {
                _s set ["kWaitLog", ""];
                _imported = true;
                { if ((_x select 1) == "") then { _base deleteAt (_x select 0); } else { _base set [(_x select 0), (_x select 1)]; }; _in deleteAt (_x select 0); } forEach _bKeys;
                _s set ["status", "in sync"];
                diag_log text format ["[EEM] compatBridge %1: %2 key(s) applied (%3)", _t, count _bKeys, _rv];
            };
        };
        // The export read above predates that import: compare again next time.
        if (_imported || {(_s getOrDefault ["kAdopting", false]) isEqualTo true}) exitWith { true };
        // Changed here: send at most 60 keys per look; the rest go next time.
        if ((_now - (_s getOrDefault ["at", -100])) >= (_r get "bridgeInterval")) then {
            _s set ["at", _now];
            private _out = [];
            { if (!(_x in _hold) && {!((_base getOrDefault [_x, ""]) isEqualTo _y)}) then { _out pushBack [_x, _y]; }; } forEach _loc;
            { if (!(_x in _loc) && {!(_x in _hold)}) then { _out pushBack [_x, ""]; }; } forEach _base;
            _out resize ((count _out) min 60);
            if ((count _out) > 0) then {
                private _bt = call EEM_fnc_newOpId;
                private _baseKey = _t call _baseOf;
                {
                    private _op = [["EEMCompat", (_baseKey + "|k|" + ((_x select 0) call _kEnc)), (_x select 1)]] call EEM_fnc_makeMissionOp;
                    _op set ["_noUndo", true];
                    _op set ["batch", _bt];
                    [_op] call EEM_fnc_sendOp;
                    if ((_x select 1) == "") then { _base deleteAt (_x select 0); (_s get "kShared") deleteAt (_x select 0); } else { _base set [(_x select 0), (_x select 1)]; (_s get "kShared") set [(_x select 0), (_x select 1)]; };
                } forEach _out;
                _seen set [(_t call _seenKey), true];
                _s set ["status", "in sync"];
                diag_log text format ["[EEM] compatBridge %1: %2 key(s) sent, batch %3", _t, count _out, _bt];
            };
        };
        true
    };

    if (_mode == "tick") exitWith {
        if ((count _rows) == 0) exitWith { false };
        if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith { false };
        if (!(missionNamespace getVariable ["EEM_missionReady", false])) exitWith { false };
        if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith { false };
        if (call EEM_fnc_applyBusy) exitWith { false };
        if (call EEM_fnc_missionHold) exitWith { false };
        private _now = diag_tickTime;
        if ((_now - (missionNamespace getVariable ["EEM_compatBridgeAt", 0])) < 1) exitWith { false };
        missionNamespace setVariable ["EEM_compatBridgeAt", _now];
        {
            private _r = _x;
            private _t = _r get "target";
            private _s = _st getOrDefault [_t, nil];
            if (isNil "_s") then { _s = createHashMapFromArray [["rx", createHashMap], ["status", "waiting"]]; _st set [_t, _s]; };
            if ((_r getOrDefault ["bridgeKeyed", false]) isEqualTo true) then { [_r, _s, _now] call _kTick; } else {
            if ((_now - (_s getOrDefault ["at", -100])) >= (_r get "bridgeInterval")) then {
                _s set ["at", _now];
                private _tk0 = diag_tickTime;
                if (_s getOrDefault ["pending", false]) then { [_r, _s] call _try; };
                private _tk1 = diag_tickTime;
                private _ex = _r call _export;
                private _ser = _ex select 1;
                private _tk2 = diag_tickTime;
                // The hash only when the export changed: a 100000-character state was hashed at
                // every look (2026-12-14). isEqualTo on the kept copy is one native compare.
                private _h = "";
                if (_ser isEqualTo (_s getOrDefault ["lastSer", 0])) then { _h = _s getOrDefault ["lastSerH", ""]; } else { _h = hashValue _ser; _s set ["lastSer", _ser]; _s set ["lastSerH", _h]; };
                private _tk3 = diag_tickTime;
                // Two writers: while another member's state is still arriving (a chunk in the last
                // 10 s whose set is not reconciled yet), this PC's change waits instead of crossing it
                // on the wire, so the last complete save never silently wins over a half-received one.
                private _inFlight = ((_now - (_s getOrDefault ["rxAt", -100])) < 10) && {!(((_s getOrDefault ["hdr", []]) param [1, ""]) isEqualTo (_s getOrDefault ["last", ""]))};
                if ((_s getOrDefault ["resend", false]) && {(_ex select 0)}) then {
                    _s set ["resend", false];
                    if ((_h isEqualTo (_s getOrDefault ["sentHash", ""])) && {(count _ser) <= (_r get "bridgeMax")}) then {
                        [_r, _ser, _s] call _send;
                    } else {
                        diag_log text format ["[EEM] compatBridge %1: torn copy not sent again (this PC's state changed since; the next send replaces it)", _t];
                    };
                };
                if (!(_ex select 0)) then {
                    _s set ["status", "export unavailable"];
                } else {
                if (!(_s getOrDefault ["adopted", false])) then {
                    // First look after the join: the session's state wins (this PC's state becomes
                    // the base, so it is not sent over it); only the host or an admin seeds a
                    // session that has none.
                    _s set ["adopted", true];
                    _s set ["localBase", _h];
                    private _hasHdr = (count (_s getOrDefault ["hdr", []])) > 0;
                    private _role = missionNamespace getVariable ["EEM_myRole", ""];
                    // No state in a session that had one on this connection: a branch or a version
                    // from before the mod's first save. Its state is "nothing": clear this PC's
                    // instead of seeding the previous branch's state into it.
                    private _wasSeen = (_t call _seenKey) in _seen;
                    if ((!_hasHdr) && {_wasSeen} && {_ser != ""}) then {
                        private _clr = [_r, "s"] call _import;
                        private _aft = _r call _export;
                        _s set ["localBase", (hashValue (_aft select 1))];
                        _s set ["last", ""];
                        if (_clr == "busy") then { _s set ["adopted", false]; _s set ["status", "waiting (the mod is busy)"]; } else { _s set ["status", ["in sync", format ["clear failed: %1", _clr]] select (_clr != "ok")]; };
                        diag_log text format ["[EEM] compatBridge %1: this session version holds no state; this PC's state cleared (%2)", _t, _clr];
                    } else {
                    if ((!_hasHdr) && {_ser != ""} && {[true, _role] call EEM_fnc_seedAllowed}) then {
                        if ((count _ser) <= (_r get "bridgeMax")) then { [_r, _ser, _s] call _send; _s set ["last", _h]; _s set ["localBase", _h]; _s set ["status", "in sync"]; };
                    } else {
                        if (!_hasHdr) then { _s set ["status", "in sync"]; };
                    };
                    };
                } else {
                    if ((_ser != "") && {!(_h isEqualTo (_s getOrDefault ["localBase", ""]))}) then {
                        if ((count _ser) > (_r get "bridgeMax")) then {
                            if (!((_s getOrDefault ["bigLogged", ""]) isEqualTo _h)) then {
                                _s set ["bigLogged", _h];
                                diag_log text format ["[EEM] compatBridge %1: %2 chars, above the limit of %3; not sent", _t, count _ser, _r get "bridgeMax"];
                                systemChat (["msg.compatTooLarge", (_r get "name"), (_r get "bridgeMax")] call EEM_fnc_tr);
                            };
                            _s set ["status", "too large"];
                        } else {
                            if (_inFlight) then {
                                if (!((_s getOrDefault ["heldLogged", ""]) isEqualTo _h)) then {
                                    _s set ["heldLogged", _h];
                                    diag_log text format ["[EEM] compatBridge %1: a state from another member is arriving, this PC's change waits for it", _t];
                                };
                                _s set ["status", "waiting (another member's change is arriving)"];
                            } else {
                                [_r, _ser, _s] call _send;
                                _s set ["last", _h];
                                _s set ["localBase", _h];
                                _s set ["status", "in sync"];
                            };
                        };
                    };
                };
                };
                // Cost of this look, for the record when it is slow: try / export / hash / the rest.
                private _tk4 = diag_tickTime;
                if (((_tk4 - _tk0) > 0.02) && {(_now - (_s getOrDefault ["slowLogAt", -100])) > 30}) then {
                    _s set ["slowLogAt", _now];
                    diag_log text format ["[EEM] compatBridge %1: slow look %2 ms (try %3, export %4, hash %5, rest %6; %7 chars, uptime %8 s)", _t, round ((_tk4 - _tk0) * 1000), round ((_tk1 - _tk0) * 1000), round ((_tk2 - _tk1) * 1000), round ((_tk3 - _tk2) * 1000), round ((_tk4 - _tk3) * 1000), count _ser, round _now];
                };
            };
            };
        } forEach _rows;
        true
    };
    diag_log text format ["[EEM] compatBridge SKIP: unknown mode %1", _mode];
    false
