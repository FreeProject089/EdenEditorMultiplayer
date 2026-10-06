    // The ops of the most recent batch in EEM_myOps (one user action), in
    // submission order. An op with no batch is a batch of one.
    //   private _ops = call EEM_fnc_batchTail;
    private _l = missionNamespace getVariable ["EEM_myOps", []];
    private _out = [];
    private _b = "";
    private _i = (count _l) - 1;
    private _go = true;
    private _cur = createHashMap;
    if (_i < 0) exitWith { _out };
    _cur = _l select _i;
    _b = _cur getOrDefault ["batch", ""];
    _out pushBack _cur;
    if (_b == "") exitWith { _out };
    _i = _i - 1;
    while { (_i >= 0) && {_go} } do {
        _cur = _l select _i;
        if ((_cur getOrDefault ["batch", ""]) == _b) then {
            _out pushBack _cur;
            _i = _i - 1;
        } else {
            _go = false;
        };
    };
    reverse _out;
    _out
