    // Pure: what an Eden without (or with) its EEM runtime should do now.
    //   [live, preview, record, switching, source] call EEM_fnc_resumePlan  ->  "none" | "live" | "apply" | "fresh" | "resume"
    // live       the runtime of this mission namespace still beats
    // preview    a preview was seen starting and not ending
    // record     a mirrored session exists (fn_previewMirror)
    // switching  EEM itself left Eden to join another session (fn_edenLeave, order still pending)
    //   live     back from a preview, the state survived: re-baseline and verify
    //   apply    File > New by EEM, the state survived: carry the pending order out now
    //   resume   back from a preview, the state is gone: init in resume mode, on the record
    //   fresh    EEM is on its way to another session: a normal init, the record is dropped
    // On 2026-12-18 an import reopened Eden on the SAME terrain. The engine kept Eden open and only
    // emptied the namespace, which looks exactly like a preview's return: the record put the old
    // session back and the pending order was never read. A pending switch wins over any record.
    params [["_live", false], ["_flag", false], ["_rec", false], ["_switching", false], ["_src", ""]];
    if (_live && _switching && {_src == "missionNew"}) exitWith { "apply" };
    if (_live) exitWith { ["none", "live"] select _flag };
    if (_switching) exitWith { "fresh" };
    // The person's own File > New: Eden's init event, or the next click in the panel, decides.
    if (_src == "missionNew") exitWith { "none" };
    if ((!_rec) && {!_flag}) exitWith { "none" };
    if ((_src == "dockLoad") && {!_flag}) exitWith { "none" };
    "resume"
