    // Put the mirrored session state back into a mission namespace Eden handed back empty.
    //
    //   [record] call EEM_fnc_previewRestore  ->  number of identities kept
    //
    // Called by init3DEN in resume mode (fn_previewResume), after init3DEN's own resets and
    // before the transport. The record is fn_previewMirror's (uiNamespace EEM_resume).
    //
    // IDENTITY. EEM_uuidToEden maps a uuid to the NUMERIC Eden id (get3DENEntityID), never to an
    // object handle: object handles die with the preview, the numeric id is what Eden writes in
    // its own scenario and reloads. That the id survives a preview is NOT measured, so no entry
    // is trusted blindly: each one must resolve to a live entity of the same shape whose class
    // and position match what the baseline of before the preview recorded for that id (within
    // 1 m). An entry that fails is dropped and counted: the heal that follows the rejoin then
    // repairs that entity from the server instead of writing A's attributes onto B.
    // A record made on another terrain is not used for identity at all.
    //
    // Undo stacks (EEM_myOps) are not restored: their preimages hold entity handles of the Eden
    // of before. The undo history of this client restarts after a preview (logged).
    params [["_r", createHashMap, [createHashMap]]];
    private _u2e = _r getOrDefault ["u2e", createHashMap];
    private _base = _r getOrDefault ["base", createHashMap];
    private _nu = createHashMap;
    private _ne = createHashMap;
    private _kept = 0;
    private _gone = 0;
    private _moved = 0;
    private _unver = 0;
    private _ra = [];
    private _k = "";
    private _ent = objNull;
    private _b = [];
    private _fp = [];
    private _dump = [];
    private _pb = [];
    private _pl = [];
    private _okCls = true;
    private _okPos = true;
    private _sameWorld = true;
    if (!(_u2e isEqualType createHashMap)) then { _u2e = createHashMap; };
    if (!(_base isEqualType createHashMap)) then { _base = createHashMap; };
    _sameWorld = ((_r getOrDefault ["world", ""]) isEqualTo worldName);
    if (!_sameWorld) then {
        diag_log text format ["[EEM] preview: restore: the record was made on %1, this Eden is on %2; identities not restored", _r getOrDefault ["world", ""], worldName];
        _u2e = createHashMap;
    };
    {
        _ra = [_y] call EEM_fnc_resolveAny;
        _k = _ra select 0;
        _ent = _ra select 1;
        if (_k == "") then {
            _gone = _gone + 1;
        } else {
            _b = _base getOrDefault [str _y, []];
            _okCls = true;
            _okPos = true;
            if ((_b isEqualType []) && {(count _b) >= 3} && {((_b select 0) isEqualTo _x)}) then {
                _dump = _b select 2;
                _fp = [_ent, _k] call EEM_fnc_previewFingerprint;
                if ((_dump isEqualType []) && {(count _dump) >= 3}) then {
                    _okCls = ((_dump select 2) isEqualTo (_fp select 0));
                    _pb = _dump select 0;
                    _pl = _fp select 1;
                    if ((_pb isEqualType []) && {(count _pb) >= 2} && {(_pl isEqualType [])} && {(count _pl) >= 2}) then {
                        _okPos = ((_pb distance2D _pl) < 1);
                    };
                };
            } else {
                // No baseline record for this id (or one of another uuid): nothing proves the
                // numeric id still names the same object, so the link is dropped; the heal
                // re-creates or re-links it from the server.
                _unver = _unver + 1;
                _okCls = false;
            };
            if (_okCls && {_okPos}) then {
                _nu set [_x, _y];
                _ne set [str _y, _x];
                _kept = _kept + 1;
            } else {
                _moved = _moved + 1;
            };
        };
    } forEach _u2e;
    missionNamespace setVariable ["EEM_uuidToEden", _nu];
    missionNamespace setVariable ["EEM_edenToUuid", _ne];
    diag_log text format ["[EEM] preview: restore: identities kept=%1 dropped: gone=%3 mismatched=%4 (of which no baseline record=%2)", _kept, _unver, _gone, _moved];
    // The session: who, where, how far. EEM_baselineFor stays empty so the join answer
    // rebuilds the baseline (its entity handles are dead) before any queued op is applied.
    missionNamespace setVariable ["EEM_sessionId", _r getOrDefault ["sid", ""]];
    missionNamespace setVariable ["EEM_menuSession", _r getOrDefault ["sid", ""]];
    missionNamespace setVariable ["EEM_lastApplied", _r getOrDefault ["lastApplied", 0]];
    missionNamespace setVariable ["EEM_branch", _r getOrDefault ["branch", "main"]];
    missionNamespace setVariable ["EEM_sessionTitle", _r getOrDefault ["title", ""]];
    missionNamespace setVariable ["EEM_resumeToken", _r getOrDefault ["tok", ""]];
    missionNamespace setVariable ["EEM_resumeSid", _r getOrDefault ["tokSid", ""]];
    missionNamespace setVariable ["EEM_resumeCid", _r getOrDefault ["tokCid", ""]];
    missionNamespace setVariable ["EEM_baselineFor", ""];
    missionNamespace setVariable ["EEM_rebaselinePending", true];
    missionNamespace setVariable ["EEM_missingRetry", true];
    missionNamespace setVariable ["EEM_selDirty", true];
    private _url = _r getOrDefault ["url", ""];
    if ((_url isEqualType "") && {_url != ""}) then { missionNamespace setVariable ["EEM_menuUrl", _url]; };
    diag_log text format ["[EEM] preview: restore: session=%1 lastApplied=%2 branch=%3 token=%4 (undo history of this client restarts here)", _r getOrDefault ["sid", ""], _r getOrDefault ["lastApplied", 0], _r getOrDefault ["branch", "main"], ((_r getOrDefault ["tok", ""]) != "")];
    _kept
