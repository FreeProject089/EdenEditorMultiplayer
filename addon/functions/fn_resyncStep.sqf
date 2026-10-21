    // RESYNC, step 3: apply the queued work in time-sliced pieces.
    //
    //   call EEM_fnc_resyncStep  ->  bool (true = work remains)
    //
    // Called by drainInbox while EEM_resyncQueue is not empty; the inbox waits until the
    // queue is done, so a live remote op can never be overwritten by an older queued
    // patch. At least one item per call, then up to EEM_resyncBudgetSec (0.02 s). Every
    // item goes through applySingle, the path a remote op takes. The last call logs
    //   [EEM] resync: done created=N patched=N links=N deleted=N rev=R
    // and sends a sync.verify so the server digest confirms the result.
    if (canSuspend) exitWith { false };
    private _q = missionNamespace getVariable ["EEM_resyncQueue", []];
    private _st = missionNamespace getVariable ["EEM_resyncStats", createHashMap];
    private _t0 = diag_tickTime;
    private _budget = missionNamespace getVariable ["EEM_resyncBudgetSec", 0.02];
    private _n = 0;
    private _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    while { ((count _q) > 0) && {((_n == 0) || {((diag_tickTime - _t0) < _budget)})} } do {
        private _it = _q deleteAt 0;
        _n = _n + 1;
        private _op = createHashMap;
        _op set ["operationId", "resync_" + (str _n) + "_" + (_it select 1)];
        _op set ["clientId", "EEM_LOCAL"];
        _op set ["sessionId", _sid];
        _op set ["revision", 0];
        _op set ["type", _it select 0];
        _op set ["entityId", _it select 1];
        _op set ["payload", _it select 2];
        [_op] call EEM_fnc_applySingle;
    };
    missionNamespace setVariable ["EEM_resyncQueue", _q];
    if ((count _q) > 0) exitWith { true };
    if ((count _st) > 0) then {
        diag_log text format ["[EEM] resync: done created=%1 patched=%2 links=%3 deleted=%4 rev=%5", _st getOrDefault ["created", 0], _st getOrDefault ["patched", 0], _st getOrDefault ["links", 0], _st getOrDefault ["deleted", 0], _st getOrDefault ["rev", 0]];
        systemChat format ["[EEM] Resync done: %1 created, %2 patched, %3 links, %4 deleted.", _st getOrDefault ["created", 0], _st getOrDefault ["patched", 0], _st getOrDefault ["links", 0], _st getOrDefault ["deleted", 0]];
        missionNamespace setVariable ["EEM_resyncStats", createHashMap];
        missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.5];
        [] call EEM_fnc_sendVerify;
    };
    false
