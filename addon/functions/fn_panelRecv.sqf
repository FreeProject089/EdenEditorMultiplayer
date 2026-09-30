    // page -> SQF. Runs in a spawn, started by the JSDialog handler in
    // fn_panelInit, and does ALL the work of a message.
    //
    // The handler itself only does `[_control, _message] spawn EEM_fnc_panelRecv;
    // true`. That split is not style. The engine keeps the browser blocked until
    // the handler RETURNS a Boolean, and a handler that throws (a bad fromJSON, a
    // type error on a hostile message) never returns one, which wedges the page
    // for good. A one-line handler cannot throw; everything that can is here.
    //
    // Envelope, all JSON arrays:
    //   ["HELLO", {..}]                       the page is up, the bridge exists
    //   ["CALL", id, "name", [args]]          do something, answer with panelResolve
    //   ["CHUNK", mid, i, n, "part"]          piece i of n of one of the above
    //
    // The page keeps every frame under ~8000 characters because the engine
    // truncates page -> SQF at 10240 without an error; a larger message arrives
    // as broken JSON. CHUNK reassembly is below.
    params ["_ctrl", "_msg"];
    if (isNil "_msg") exitWith {
        diag_log "[EEM] panelRecv: called without a message, ignored";
    };
    if !(_msg isEqualType "") exitWith {
        diag_log "[EEM] panelRecv: message is not a string, ignored";
    };
    private _req = fromJSON _msg;
    if (isNil "_req") exitWith {
        diag_log text format ["[EEM] panelRecv: malformed JSON from the page (length %1)", count _msg];
    };
    if !(_req isEqualType []) exitWith {
        diag_log "[EEM] panelRecv: envelope is not an array, ignored";
    };
    if ((count _req) < 1) exitWith {
        diag_log "[EEM] panelRecv: empty envelope, ignored";
    };
    private _tag = _req select 0;
    if !(_tag isEqualType "") exitWith {
        diag_log "[EEM] panelRecv: envelope tag is not a string, ignored";
    };

    if (_tag == "HELLO") exitWith {
        uiNamespace setVariable ["EEM_panelReady", true];
        uiNamespace setVariable ["EEM_panelHelloAt", diag_tickTime];
        private _since = diag_tickTime - (uiNamespace getVariable ["EEM_panelOpenAt", diag_tickTime]);
        diag_log text format ["[EEM] panel: HELLO received %1 s after open, bridge is up", _since];
        private _info = [] call EEM_fnc_panelInfo;
        private _json = [_info] call EEM_fnc_valToJson;
        private _b64 = _ctrl ctrlWebBrowserAction ["ToBase64", _json];
        _ctrl ctrlWebBrowserAction ["ExecJS", format ["window.EEMP && EEMP._ack('%1');", _b64]];
        // Drain what was pushed before the page could receive it.
        private _q = uiNamespace getVariable ["EEM_panelQueue", []];
        uiNamespace setVariable ["EEM_panelQueue", []];
        {
            private _qc = _x select 0;
            private _qj = _x select 1;
            private _qb = _ctrl ctrlWebBrowserAction ["ToBase64", _qj];
            _ctrl ctrlWebBrowserAction ["ExecJS", format ["window.EEMP && EEMP._push('%1','%2');", _qc, _qb]];
        } forEach _q;
        if ((count _q) > 0) then {
            diag_log text format ["[EEM] panel: delivered %1 message(s) queued before HELLO", count _q];
        };
    };

    if (_tag == "CHUNK") exitWith {
        if ((count _req) < 5) exitWith {
            diag_log "[EEM] panelRecv: CHUNK envelope too short, ignored";
        };
        private _mid = _req select 1;
        private _i = _req select 2;
        private _n = _req select 3;
        private _part = _req select 4;
        if (!(_mid isEqualType "") || {!(_i isEqualType 0)} || {!(_n isEqualType 0)} || {!(_part isEqualType "")}) exitWith {
            diag_log "[EEM] panelRecv: CHUNK has the wrong field types, ignored";
        };
        if ((_n < 2) || {_n > 64} || {_i < 0} || {_i >= _n}) exitWith {
            diag_log text format ["[EEM] panelRecv: CHUNK index %1 of %2 is out of range, ignored", _i, _n];
        };
        // Entry: [startedAt, parts]. Two bounds on the in-flight sequences:
        //   * expiry: one that is not completed within 30 s is dropped (a page
        //     that died mid-message would otherwise leave its parts here for the
        //     rest of the session);
        //   * cap: past 8, the oldest is dropped.
        private _store = uiNamespace getVariable ["EEM_panelChunks", createHashMap];
        private _stale = [];
        {
            private _t0 = 0;
            if ((_y isEqualType []) && {(count _y) == 2}) then { _t0 = _y select 0; };
            if ((diag_tickTime - _t0) > 30) then { _stale pushBack _x; };
        } forEach _store;
        {
            _store deleteAt _x;
            diag_log text format ["[EEM] panelRecv: CHUNK sequence %1 expired (not completed in 30 s), dropped", _x];
        } forEach _stale;
        if ((!(_mid in _store)) && {(count _store) >= 8}) then {
            private _oldest = "";
            private _oldestT = 1e12;
            {
                private _tk = 0;
                if ((_y isEqualType []) && {(count _y) == 2}) then { _tk = _y select 0; };
                if (_tk < _oldestT) then { _oldestT = _tk; _oldest = _x; };
            } forEach _store;
            _store deleteAt _oldest;
            diag_log text format ["[EEM] panelRecv: too many unfinished CHUNK sequences, dropped %1", _oldest];
        };
        private _ent = _store getOrDefault [_mid, [diag_tickTime, []]];
        private _parts = _ent select 1;
        // Frames are sent in order by one synchronous call each, so a chunk that
        // is not the next one means a frame was lost. Say so and drop the message
        // instead of stitching a corrupt one together.
        if (_i != (count _parts)) exitWith {
            _store deleteAt _mid;
            uiNamespace setVariable ["EEM_panelChunks", _store];
            diag_log text format ["[EEM] panelRecv: CHUNK %1 of %2 arrived out of order for %3, message dropped", _i, _n, _mid];
        };
        _parts pushBack _part;
        if ((_i + 1) < _n) then {
            _store set [_mid, [_ent select 0, _parts]];
            uiNamespace setVariable ["EEM_panelChunks", _store];
        } else {
            _store deleteAt _mid;
            uiNamespace setVariable ["EEM_panelChunks", _store];
            private _whole = _parts joinString "";
            [_ctrl, _whole] call EEM_fnc_panelRecv;
        };
    };

    if (_tag == "CALL") exitWith {
        if ((count _req) < 3) exitWith {
            diag_log "[EEM] panelRecv: CALL envelope too short, ignored";
        };
        private _id = _req select 1;
        private _name = _req select 2;
        private _args = [];
        if ((count _req) > 3) then { _args = _req select 3; };
        if !(_id isEqualType 0) exitWith {
            diag_log "[EEM] panelRecv: CALL id is not a number, ignored";
        };
        if !(_name isEqualType "") exitWith {
            diag_log "[EEM] panelRecv: CALL name is not a string, answered with an error";
            [_id, false, "bad-name"] call EEM_fnc_panelResolve;
        };
        if !(_args isEqualType []) then { _args = []; };
        private _ok = true;
        private _res = "";
        try {
            _res = [_name, _args] call EEM_fnc_panelCall;
        } catch {
            _ok = false;
            _res = str _exception;
            diag_log text format ["[EEM] panelRecv: handler %1 threw: %2", _name, _exception];
        };
        if (isNil "_res") then { _res = ""; };
        [_id, _ok, _res] call EEM_fnc_panelResolve;
    };

    diag_log text format ["[EEM] panelRecv: unknown envelope tag %1, ignored", _tag];
