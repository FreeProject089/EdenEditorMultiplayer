    // When a ban ends, as the server's epoch milliseconds turned into "HH:MM" UTC, or "?" when the
    // value cannot be told (missing, 0, seconds instead of milliseconds, garbage).
    //   [untilMs] call EEM_fnc_banUntil  ->  string
    // SQF numbers are 32-bit floats: an epoch in ms keeps about two minutes of precision, plenty for
    // a time of day. Only the time of day is shown: a ban lasts at most 24 hours.
    params [["_u", 0]];
    if (!(_u isEqualType 0)) exitWith { "?" };
    if (!(finite _u)) exitWith { "?" };
    if (_u < 1000000000000) exitWith { "?" };
    private _sec = _u / 1000;
    private _day = _sec - ((floor (_sec / 86400)) * 86400);
    private _h = floor (_day / 3600);
    private _mi = floor ((_day - (_h * 3600)) / 60);
    format ["%1:%2 UTC", ([str _h, "0" + str _h] select (_h < 10)), ([str _mi, "0" + str _mi] select (_mi < 10))]
