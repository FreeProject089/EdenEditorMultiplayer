    params ["_payload"];
    // BINARY form: section set3DENMissionAttribute [class, value]
    private _section = _payload getOrDefault ["section", "Scenario"];
    (_section) set3DENMissionAttribute [_payload get "key", _payload get "value"];
