    // Reassemble split messages, one fragment per call.
    //   [message] call EEM_fnc_fragFeed  ->  the rebuilt JSON text once the last part is in, else ""
    // Two producers share the buffer:
    //   "frag"       server -> client: {v:1,kind:"frag",fragId,i,n,part}
    //   "ext.chunk"  extension -> SQF, for frames larger than the callExtension
    //                output buffer: {v:1,kind:"ext.chunk",id,i,n,d}
    // Bounded: 16 messages in flight, 4096 parts each, incomplete ones dropped after 30 s (fn_fragSweep),
    // and a size cap by the kind of the message being rebuilt, read from the start of part 0
    // ({"v":1,"kind":"..."}, the server writes v and kind first): 8 MiB for the kinds that carry a whole
    // mission (the server sends those unbounded: session.state, snapshot and branch states, history,
    // export), 1 MiB for everything else (the server's own frame limit), 8 MiB until part 0 is in. A
    // message is refused as soon as its size is known to pass the cap: every part but the last is full,
    // so n-1 times a non-last part is a floor. Its later parts are then dropped without a word.
    params ["_m"];
    if (!(_m isEqualType createHashMap)) exitWith { "" };
    private _kind = _m getOrDefault ["kind", ""];
    private _id = _m getOrDefault ["fragId", nil];
    if (isNil "_id") then { _id = _m getOrDefault ["id", ""]; };
    if (!(_id isEqualType "")) then { _id = str _id; };
    private _part = _m getOrDefault ["part", nil];
    if (isNil "_part") then { _part = _m getOrDefault ["d", nil]; };
    private _i = _m getOrDefault ["i", -1];
    private _n = _m getOrDefault ["n", 0];
    private _sane = false;
    if ((!isNil "_part") && {(_id != "")} && {(_i isEqualType 0)} && {(_n isEqualType 0)}) then {
        if ((_part isEqualType "") && {(_i >= 0)} && {(_i < _n)} && {(_n <= 4096)}) then { _sane = true; };
    };
    if (!_sane) exitWith {
        diag_log text format ["[EEM] frag: malformed fragment kind=%1 id=%2, dropped", _kind, _id];
        ""
    };

    call EEM_fnc_fragSweep;
    private _key = _kind + ":" + _id;
    private _refused = missionNamespace getVariable ["EEM_fragRefused", []];
    if (!(_refused isEqualType [])) then { _refused = []; };
    if (_key in _refused) exitWith { "" };
    private _frags = missionNamespace getVariable ["EEM_frags", createHashMap];
    missionNamespace setVariable ["EEM_frags", _frags];
    if ((!(_key in _frags)) && {((count _frags) >= 16)}) exitWith {
        diag_log text format ["[EEM] frag: too many messages in flight, dropped part of %1", _key];
        ""
    };
    private _ent = _frags getOrDefault [_key, nil];
    if (isNil "_ent") then {
        _ent = [diag_tickTime, _n, createHashMap, 0, 0, ""];
        _frags set [_key, _ent];
    };
    // n is fixed by the first fragment: a later one that disagrees, or whose
    // index falls outside it, could complete the message early with holes.
    private _nStored = _ent select 1;
    if ((_n != _nStored) || {(_i >= _nStored)}) exitWith {
        diag_log text format ["[EEM] frag: fragment %1 disagrees with the stored n=%2 (n=%3 i=%4), dropped", _key, _nStored, _n, _i];
        ""
    };
    private _parts = _ent select 2;
    if (!((str _i) in _parts)) then {
        _parts set [str _i, _part];
        _ent set [3, (_ent select 3) + 1];
        _ent set [4, (_ent select 4) + (count _part)];
    };
    // The inner kind, from part 0: the cap depends on it.
    if ((_i == 0) && {(_ent select 5) == ""}) then {
        private _pre = "{""v"":1,""kind"":""";
        // Not the expected start: the kind stays unknown and the 8 MiB cap holds.
        private _ik = "*";
        if ((_part find _pre) == 0) then {
            _ik = _part select [count _pre, 40];
            _ik = _ik select [0, (_ik find """") max 0];
        };
        if (_ik == "") then { _ik = "*"; };
        _ent set [5, _ik];
    };
    private _big = ["op.broadcast", "session.state", "branch.state", "snapshot.state", "sync.full.state", "sync.entities.page", "diff.state", "snapshot.diffState", "branch.mergePreview", "mission.replaced", "commit.data", "commit.diffState", "eem.export", "eem.history", "commit.list", "snapshot.list", "branch.list", "sync.digests.page", "sync.mismatch", "*"];
    private _cap = 8388608;
    if (((_ent select 5) != "") && {!((_ent select 5) in _big)}) then { _cap = 1048576; };
    private _floor = _ent select 4;
    if (_i < (_n - 1)) then { _floor = _floor max ((count _part) * (_n - 1)); };
    if (_floor > _cap) exitWith {
        diag_log text format ["[EEM] frag: message %1 (kind %2) would pass %3 bytes (at least %4 in %5 parts), refused", _key, _ent select 5, _cap, _floor, _n];
        _frags deleteAt _key;
        _refused pushBack _key;
        if ((count _refused) > 32) then { _refused deleteAt 0; };
        missionNamespace setVariable ["EEM_fragRefused", _refused];
        ""
    };
    if ((_ent select 3) < (_ent select 1)) exitWith { "" };

    private _out = [];
    private _total = _ent select 1;
    for "_k" from 0 to (_total - 1) do {
        _out pushBack (_parts getOrDefault [str _k, ""]);
    };
    _frags deleteAt _key;
    diag_log text format ["[EEM] frag: message %1 reassembled from %2 parts", _key, _total];
    _out joinString ""
