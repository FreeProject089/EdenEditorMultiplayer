    // Decode one extension poll payload (a JSON array of messages) and queue each message.
    //   [raw] call EEM_fnc_onNetFrame
    params ["_raw"];
    missionNamespace setVariable ["EEM_lastFrame", _raw];
    private _msgs = [_raw] call EEM_fnc_jsonParse;
    if (isNil "_msgs" || {!(_msgs isEqualType [])}) exitWith {
        // Log a truncated copy: the RPT is the only evidence of a transport bug.
        private _head = _raw;
        if (_head isEqualType "") then { if ((count _head) > 120) then { _head = (_head select [0, 120]) + "..."; }; };
        diag_log text format ["[EEM] net: poll payload did not decode as array (len=%1) head=%2", count _raw, _head];
    };
    {
        private _mk = "";
        if (_x isEqualType createHashMap) then { _mk = _x getOrDefault ["kind", ""]; };
        if ((_mk == "frag") || {(_mk == "ext.chunk")}) then {
            // Part of a larger message (server frag, or an extension chunk of a frame
            // bigger than the output buffer): reassemble, then dispatch as usual.
            // The outer parse has finished, so the shared parser cursor is free.
            private _whole = [_x] call EEM_fnc_fragFeed;
            if (_whole != "") then {
                private _rm = [_whole] call EEM_fnc_jsonParse;
                if (isNil "_rm") then {
                    diag_log text format ["[EEM] frag: reassembled message did not decode (len=%1)", count _whole];
                } else {
                    // An extension chunk can carry a server frag frame: one more
                    // level of reassembly, never deeper.
                    private _rk = "";
                    if (_rm isEqualType createHashMap) then { _rk = _rm getOrDefault ["kind", ""]; };
                    if (_rk == "frag") then {
                        private _whole2 = [_rm] call EEM_fnc_fragFeed;
                        if (_whole2 != "") then {
                            private _rm2 = [_whole2] call EEM_fnc_jsonParse;
                            if (!isNil "_rm2") then { [_rm2] call EEM_fnc_dispatchMsg; };
                        };
                    } else {
                        [_rm] call EEM_fnc_dispatchMsg;
                    };
                };
            };
        } else {
            [_x] call EEM_fnc_dispatchMsg;
        };
    } forEach _msgs;
