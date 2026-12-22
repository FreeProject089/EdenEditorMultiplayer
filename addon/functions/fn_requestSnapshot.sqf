    // Ask the server for a fresh snapshot (its history no longer reaches our revision).
    //   [] call EEM_fnc_requestSnapshot
    //   ["refused"] call EEM_fnc_requestSnapshot   the server said rate-limited (a large session, asked
    //                                              for many times): once more in 10 s, or this game
    //                                              would stay on the old content for good
    if ((_this isEqualType []) && {(_this param [0, ""]) isEqualTo "refused"}) exitWith {
        if ((missionNamespace getVariable ["EEM_snapRetry", ""]) != "") exitWith { diag_log "[EEM] snapshot request refused, a retry is already waiting"; false };
        missionNamespace setVariable ["EEM_snapRetry", missionNamespace getVariable ["EEM_sessionId", ""]];
        diag_log "[EEM] snapshot request refused (rate-limited), asking again in 10 s";
        [] spawn {
            uiSleep 10;
            private _for = missionNamespace getVariable ["EEM_snapRetry", ""];
            missionNamespace setVariable ["EEM_snapRetry", ""];
            if ((_for != "") && {_for isEqualTo (missionNamespace getVariable ["EEM_sessionId", ""])}) then { [] call EEM_fnc_requestSnapshot; } else { diag_log "[EEM] snapshot retry dropped, another session is open"; };
        };
        true
    };
    diag_log "[EEM] history trimmed server-side — requesting fresh snapshot";
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "snapshot.request"]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
