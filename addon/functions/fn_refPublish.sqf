    // Reference copy: after a local save, a member whose scene is complete publishes its
    // mission.sqm through mission-file sync, as eem_reference\mission_reference.sqm in the mission
    // folder (Eden never loads it). Whole file, last complete writer wins (docs/dev/sync.md).
    //   [] call EEM_fnc_refPublish  ->  bool (true = the extension was asked to copy and upload)
    // Called 1.5 s after OnMissionSave (fn_localCopySaved), so the file Eden wrote is complete.
    // The extension copies only when the folder is bound and the content changed.
    if (!((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true)) exitWith { diag_log "[EEM] refPublish: not in a session, no reference copy"; false };
    if (!((profileNamespace getVariable ["EEM_mfEnabled", true]) isEqualTo true)) exitWith { diag_log "[EEM] refPublish: mission file sync is off (user setting), no reference copy"; false };
    if ((missionNamespace getVariable ["EEM_detached", false]) isEqualTo true) exitWith { diag_log "[EEM] refPublish: detached, no reference copy"; false };
    if (call EEM_fnc_missionHold) exitWith { diag_log "[EEM] refPublish: mission change pending, no reference copy"; false };
    // Only a folder that is syncing now: never write into a folder bound to another mission.
    private _ms = "EEM" callExtension ["mfile.status", []];
    private _mst = "";
    if ((_ms isEqualType []) && {(count _ms) > 0}) then { _mst = _ms select 0; };
    if (!(_mst isEqualType "")) then { _mst = ""; };
    private _st0 = "";
    if ((count (_mst splitString "|")) > 0) then { _st0 = (_mst splitString "|") select 0; };
    if (!(_st0 in ["synced", "syncing"])) exitWith { diag_log text format ["[EEM] refPublish: mission files not syncing (%1), no reference copy", _st0]; false };
    private _miss = missionNamespace getVariable ["EEM_missing", createHashMap];
    if (!(_miss isEqualType createHashMap)) then { _miss = createHashMap; };
    private _role = missionNamespace getVariable ["EEM_myRole", ""];
    private _age = -1;
    private _ri = "EEM" callExtension ["mfile.refinfo", []];
    private _rs = "-";
    if ((_ri isEqualType []) && {(count _ri) > 0}) then { _rs = _ri select 0; };
    if (!(_rs isEqualType "")) then { _rs = "-"; };
    private _parts = _rs splitString "|";
    if ((count _parts) >= 2) then { _age = parseNumber (_parts select ((count _parts) - 1)); };
    private _now = diag_tickTime;
    private _d = [((count _miss) == 0), (_role isEqualTo "host"), _role, _age, (uiNamespace getVariable ["EEM_refPubAt", -100000]), _now] call EEM_fnc_refPublishDecide;
    if (!(_d select 0)) exitWith {
        diag_log text format ["[EEM] refPublish: not published (%1; parked=%2 role=%3 reference age=%4 s)", _d select 1, count _miss, _role, _age];
        false
    };
    uiNamespace setVariable ["EEM_refPubAt", _now];
    private _r = "EEM" callExtension ["mfile.reference", []];
    diag_log text format ["[EEM] refPublish: reference copy requested (%1), extension answered %2", _d select 1, _r];
    true
