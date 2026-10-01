    // Reassembly of split messages. Two producers, one buffer:
    //   kind "frag"       server -> client (contract C2):
    //                     {v:1,kind:"frag",fragId,i,n,part}
    //   kind "ext.chunk"  extension -> SQF, for a frame larger than the
    //                     callExtension output buffer:
    //                     {v:1,kind:"ext.chunk",id,i,n,d}
    // Concatenating the parts in i order yields the original JSON text.
    //
    // Returns the rebuilt text when the last part arrives, "" otherwise.
    //
    // BOUNDED: at most 16 messages in flight, 8 MiB of text per message, and a
    // buffer that is not completed within 30 s is dropped (fragSweep).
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
    private _frags = missionNamespace getVariable ["EEM_frags", createHashMap];
    missionNamespace setVariable ["EEM_frags", _frags];
    if ((!(_key in _frags)) && {((count _frags) >= 16)}) exitWith {
        diag_log text format ["[EEM] frag: too many messages in flight, dropped part of %1", _key];
        ""
    };
    private _ent = _frags getOrDefault [_key, nil];
    if (isNil "_ent") then {
        _ent = [diag_tickTime, _n, createHashMap, 0, 0];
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
    if ((_ent select 4) > 8388608) exitWith {
        diag_log text format ["[EEM] frag: message %1 exceeds 8 MiB, dropped", _key];
        _frags deleteAt _key;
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
