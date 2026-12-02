    // "Copy on this PC": save the Eden mission now or not. Pure (AT136): every input is in _f.
    //   [flags] call EEM_fnc_localCopyDecide  ->  [action, why]
    //   action: "save" (do3DENAction MissionSave) | "ask" (Save As, prefilled) | "wait" | "skip"
    // flags: min (0 off, 2, 5, 10), reason (interval | version | leave | closed), now, savedAt,
    // reqAt, joined, detached, worldOk, hold, busy, preview, dialog, saved (missionName != ""),
    // nameOk (the loaded mission is <target>.<world>), target, asks, askAt.
    // A plain MissionSave only ever writes the folder already named after the session: a
    // member's own mission is never overwritten. Asked at most twice per session (the second
    // time 10 min after a refusal), never at leave.
    if ((count _this) < 1) exitWith { diag_log "[EEM] localCopyDecide: no flags"; ["skip", "no-flags"] };
    private _f = _this select 0;
    if (!(_f isEqualType createHashMap)) exitWith { diag_log "[EEM] localCopyDecide: flags is not a hashmap"; ["skip", "no-flags"] };
    private _min = _f getOrDefault ["min", 5];
    private _reason = _f getOrDefault ["reason", "interval"];
    private _now = _f getOrDefault ["now", 0];
    if ((!(_min isEqualType 0)) || {_min <= 0}) exitWith { ["skip", "off"] };
    if (!((_f getOrDefault ["joined", false]) isEqualTo true)) exitWith { ["skip", "no-session"] };
    if ((_f getOrDefault ["detached", false]) isEqualTo true) exitWith { ["skip", "detached"] };
    if (!((_f getOrDefault ["worldOk", false]) isEqualTo true)) exitWith { ["skip", "other-terrain"] };
    if ((_f getOrDefault ["preview", false]) isEqualTo true) exitWith { ["skip", "preview"] };
    if ((_f getOrDefault ["dialog", false]) isEqualTo true) exitWith { ["skip", "dialog-open"] };
    if (((_f getOrDefault ["target", ""]) isEqualTo "")) exitWith { ["skip", "no-name"] };
    if ((_f getOrDefault ["hold", false]) isEqualTo true) exitWith { ["wait", "held"] };
    if ((_f getOrDefault ["busy", false]) isEqualTo true) exitWith { ["wait", "busy"] };
    // Not saved under the session's name yet: the Save As window, prefilled, at most twice.
    private _nameOk = (_f getOrDefault ["nameOk", false]) isEqualTo true;
    private _asks = _f getOrDefault ["asks", 0];
    if (!(_asks isEqualType 0)) then { _asks = 0; };
    if ((!_nameOk) && {_reason == "leave"}) exitWith { ["skip", "not-saved"] };
    if ((!_nameOk) && {_asks <= 0}) exitWith { ["ask", "first"] };
    if ((!_nameOk) && {_asks == 1} && {(_now - (_f getOrDefault ["askAt", 0])) >= 600}) exitWith { ["ask", "again"] };
    if (!_nameOk) exitWith { ["skip", "not-saved"] };
    if ((_now - (_f getOrDefault ["reqAt", -100000])) < 60) exitWith { ["wait", "min-60s"] };
    if ((_reason == "interval") && {(_now - (_f getOrDefault ["savedAt", -100000])) < (_min * 60)}) exitWith { ["wait", "interval"] };
    ["save", _reason]
