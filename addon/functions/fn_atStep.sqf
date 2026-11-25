    // Autotest progress marker: logs a numbered step so a gap in the RPT shows
    // where a script aborted (see AGENTS.md §4.7).
    params ["_name"];
    private _n = (missionNamespace getVariable ["EEM_atStep", 0]) + 1;
    missionNamespace setVariable ["EEM_atStep", _n];
    diag_log text format ["[EEM-AT] step %1: %2", _n, _name];
