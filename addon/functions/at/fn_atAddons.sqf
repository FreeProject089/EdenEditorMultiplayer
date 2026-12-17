    // Autotest cases AT375-AT384: a New / Load held across a preview, the "Sync mission" question,
    // the Addons window's rows, this PC's yes to an addon's code, the licence notice.
    // A separate function with locals declared up front, so a refused form only loses these cases
    // (AGENTS.md 4.15). The rows are built from made-up extension answers: the cases never read or
    // write the real addons folder. Every variable a case writes is put back.
    private _ok = false;
    private _r = createHashMap;
    private _fake = createHashMap;
    private _keep = [];
    private _names = ["EEM_uuidToEden", "EEM_edenToUuid", "EEM_sessionId", "EEM_menuSession", "EEM_lastApplied", "EEM_branch", "EEM_sessionTitle", "EEM_resumeToken", "EEM_resumeSid", "EEM_resumeCid", "EEM_baselineFor", "EEM_rebaselinePending", "EEM_missingRetry", "EEM_selDirty", "EEM_menuUrl", "EEM_missionChanged"];
    private _uiKeep = [];
    private _mcw = "";
    private _q0 = "";
    private _q5 = "";
    private _ans = createHashMap;
    private _rows = [];
    private _byF = createHashMap;
    private _crows = [];
    private _texts = [];
    private _reasons = ["not-found", "not-addon", "is-eem", "too-large", "bad-zip", "unsafe-name", "exists", "link", "bad-name", "io"];
    private _io = "";
    private _rec = createHashMap;
    private _rec2 = createHashMap;
    private _trustWas = [];
    private _a = false;
    private _b = false;
    private _c = false;
    private _d = false;
    private _seenWas = [];
    private _res = [];
    private _dir = "";
    private _mk = {
        params ["_folder", "_ok", "_reason", "_extra"];
        private _h = createHashMapFromArray [["folder", _folder], ["from", "folder"], ["ok", _ok], ["new", false], ["reason", _reason], ["detail", ""], ["id", ""], ["name", ""], ["version", "1.0"], ["authors", []], ["code", false], ["onLine", false]];
        { _h set [(_x select 0), (_x select 1)]; } forEach _extra;
        _h
    };

    // AT375 - a New / Load not answered yet survives a preview: the mirror carries it, the restore
    // puts it back, so sync stays held instead of silently sending the new mission.
    if (!is3DEN) then {
        ["AT375.previewKeepsMissionHold", false, "not in Eden", "the case needs Eden"] call EEM_fnc_atCheck;
    } else {
        { _keep pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
        // Kept inside an array: an unset variable stays nil there without an undefined-variable read.
        _uiKeep = [uiNamespace getVariable "EEM_resume", uiNamespace getVariable "EEM_resumeAt"];
        missionNamespace setVariable ["EEM_missionChanged", "load"];
        [true] call EEM_fnc_previewMirror;
        _r = uiNamespace getVariable ["EEM_resume", createHashMap];
        _a = (_r isEqualType createHashMap) && {(_r getOrDefault ["missionChanged", ""]) isEqualTo "load"};
        missionNamespace setVariable ["EEM_missionChanged", ""];
        _fake = createHashMap;
        if (_r isEqualType createHashMap) then { { _fake set [_x, _y]; } forEach _r; };
        _fake set ["u2e", createHashMap];
        _fake set ["base", createHashMap];
        _fake set ["world", worldName];
        [_fake] call EEM_fnc_previewRestore;
        _mcw = missionNamespace getVariable ["EEM_missionChanged", ""];
        _b = _mcw isEqualTo "load";
        // And nothing is invented when there was no hold.
        _fake set ["missionChanged", ""];
        missionNamespace setVariable ["EEM_missionChanged", ""];
        [_fake] call EEM_fnc_previewRestore;
        _c = (missionNamespace getVariable ["EEM_missionChanged", ""]) isEqualTo "";
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _keep;
        uiNamespace setVariable ["EEM_resume", _uiKeep select 0];
        uiNamespace setVariable ["EEM_resumeAt", _uiKeep select 1];
        ["AT375.previewKeepsMissionHold", _a && _b && _c, format ["mirrored=%1 restored=%2 (%3) noHoldStaysEmpty=%4", _a, _b, _mcw, _c]] call EEM_fnc_atCheck;
    };

    // AT376 - "Sync mission" asks first, and an empty mission says EMPTY in words.
    _q0 = [0, "at376_mission"] call EEM_fnc_missionShareAsk;
    _q5 = [5, "at376_mission"] call EEM_fnc_missionShareAsk;
    _ok = (_q0 isEqualTo (["dock.confirm.missionShareEmpty", "at376_mission"] call EEM_fnc_tr)) && {_q5 isEqualTo (["dock.confirm.missionShare", "at376_mission", 5] call EEM_fnc_tr)} && {_q0 != _q5} && {(_q5 find "at376_mission") >= 0};
    ["AT376.missionShareAsks", _ok, format ["empty='%1' five='%2'", _q0, _q5]] call EEM_fnc_atCheck;

    // AT377 - rows from an extension answer: a valid addon not loaded says restart, a refused one
    // says refused with its reason, a valid one on the -mod= line says loaded.
    _ans = createHashMapFromArray [["dir", "C:\EEM\addons"], ["hasAdd", false], ["more", 0], ["rows", [
        ["@AtNew", true, "", [["name", "At New"], ["authors", ["Ann"]]]] call _mk,
        ["@AtBad", false, "not-addon", []] call _mk,
        ["@AtOn", true, "", [["name", "At On"], ["onLine", true]]] call _mk
    ]]];
    _rows = [_ans, [], []] call EEM_fnc_addonRows;
    _byF = createHashMap;
    { _byF set [(_x get "folder"), _x]; } forEach _rows;
    _a = ((_byF getOrDefault ["@AtNew", createHashMap]) getOrDefault ["state", ""]) isEqualTo "restart";
    _b = ((_byF getOrDefault ["@AtBad", createHashMap]) getOrDefault ["state", ""]) isEqualTo "refused";
    _c = ((_byF getOrDefault ["@AtOn", createHashMap]) getOrDefault ["state", ""]) isEqualTo "loaded";
    _d = (((_byF getOrDefault ["@AtNew", createHashMap]) getOrDefault ["detail", ""]) find "Ann") >= 0;
    ["AT377.addonRowsStates", ((count _rows) == 3) && _a && _b && _c && _d, format ["rows=%1 restart=%2 refused=%3 loaded=%4 author shown=%5", count _rows, _a, _b, _c, _d]] call EEM_fnc_atCheck;

    // AT378 - an addon whose sheet this game loaded: switched off here says off; unreviewed code
    // without this PC's yes waits; with it, loaded; an official sheet is listed as official; a sheet
    // loaded from outside the folder (a Workshop mod) is listed so its code can get the yes; a mod
    // with no sheet is not an addon and is not listed.
    _crows = [
        createHashMapFromArray [["id", "at_off"], ["mod", "@AtOff"], ["name", "x"], ["official", false], ["enabled", false], ["carriesCode", false], ["reviewed", false], ["trusted", false]],
        createHashMapFromArray [["id", "at_code"], ["mod", "@AtCode"], ["name", "y"], ["official", false], ["enabled", true], ["carriesCode", true], ["reviewed", false], ["trusted", false]],
        createHashMapFromArray [["id", "at_yes"], ["mod", "@AtYes"], ["name", "z"], ["official", false], ["enabled", true], ["carriesCode", true], ["reviewed", false], ["trusted", true]],
        createHashMapFromArray [["id", "at_official"], ["mod", "@Other"], ["name", "Official One"], ["official", true], ["enabled", true], ["carriesCode", true], ["reviewed", true]],
        createHashMapFromArray [["id", "at_ws"], ["mod", "@WorkshopMod"], ["sheet", "AT_WsSheet"], ["name", "Workshop One"], ["official", false], ["enabled", true], ["carriesCode", true], ["reviewed", false], ["trusted", false]],
        createHashMapFromArray [["id", ""], ["mod", "@AutoOnly"], ["sheet", ""], ["name", "No sheet"], ["official", false], ["enabled", true], ["carriesCode", false], ["reviewed", false]]
    ];
    _ans = createHashMapFromArray [["dir", "C:\EEM\addons"], ["rows", [["@AtOff", true, "", []] call _mk, ["@AtCode", true, "", []] call _mk, ["@AtYes", true, "", []] call _mk]]];
    _rows = [_ans, [], _crows] call EEM_fnc_addonRows;
    _byF = createHashMap;
    { _byF set [([(_x get "folder"), (_x get "sheet")] select ((_x get "folder") == "")), _x]; } forEach _rows;
    _a = ((_byF getOrDefault ["@AtOff", createHashMap]) getOrDefault ["state", ""]) isEqualTo "off";
    _b = (((_byF getOrDefault ["@AtCode", createHashMap]) getOrDefault ["state", ""]) isEqualTo "waitYes") && {((_byF getOrDefault ["@AtCode", createHashMap]) getOrDefault ["needsYes", false]) isEqualTo true};
    _c = ((_byF getOrDefault ["@AtYes", createHashMap]) getOrDefault ["state", ""]) isEqualTo "loaded";
    _d = ((_byF getOrDefault ["at_official", createHashMap]) getOrDefault ["state", ""]) isEqualTo "official";
    _ok = ((_byF getOrDefault ["at_ws", createHashMap]) getOrDefault ["state", ""]) isEqualTo "waitYes";
    ["AT378.addonRowsSheets", ((count _rows) == 5) && _a && _b && _c && _d && _ok, format ["rows=%1 (want 5) off=%2 waitYes=%3 trusted loaded=%4 official=%5 workshop sheet waits=%6", count _rows, _a, _b, _c, _d, _ok]] call EEM_fnc_atCheck;

    // AT379 - every refusal code has its own words, and an unknown code falls back to "io".
    _texts = _reasons apply { ["reason", _x] call EEM_fnc_addonRows };
    _io = ["reason", "io"] call EEM_fnc_addonRows;
    _ok = ((count (_texts arrayIntersect _texts)) == (count _reasons)) && {({_x == ""} count _texts) == 0} && {(["reason", "at379-unknown"] call EEM_fnc_addonRows) isEqualTo _io};
    ["AT379.addonReasons", _ok, format ["%1 codes, %2 distinct texts", count _reasons, count (_texts arrayIntersect _texts)]] call EEM_fnc_atCheck;

    // AT380 - nothing with unreviewed code runs without this PC's yes, and an update that calls
    // something new asks again (the yes is bound to the function list).
    _trustWas = +(profileNamespace getVariable ["EEM_compatTrusted", []]);
    _rec = createHashMapFromArray [["id", "at380"], ["target", "AT380_Mod"], ["functions", ["fnB", "fnA"]]];
    _rec2 = createHashMapFromArray [["id", "at380"], ["target", "AT380_Mod"], ["functions", ["fnA", "fnB", "fnC"]]];
    profileNamespace setVariable ["EEM_compatTrusted", []];
    _a = !(["get", _rec] call EEM_fnc_addonTrust);
    ["set", _rec, true] call EEM_fnc_addonTrust;
    _b = ["get", _rec] call EEM_fnc_addonTrust;
    _c = !(["get", _rec2] call EEM_fnc_addonTrust);
    ["set", _rec, false] call EEM_fnc_addonTrust;
    _d = !(["get", _rec] call EEM_fnc_addonTrust);
    profileNamespace setVariable ["EEM_compatTrusted", _trustWas];
    saveProfileNamespace;
    ["AT380.addonTrustAsked", _a && _b && _c && _d, format ["noYesFirst=%1 yesKept=%2 newFunctionAsksAgain=%3 takenBack=%4 key=%5", _a, _b, _c, _d, ["key", _rec] call EEM_fnc_addonTrust]] call EEM_fnc_atCheck;

    // AT381 - the licence notice: shown the first time, not again, again when the licence changes,
    // never while something is under way.
    _a = ["needed", "", "GPL-3.0", false] call EEM_fnc_licenceNotice;
    _b = !(["needed", "GPL-3.0", "GPL-3.0", false] call EEM_fnc_licenceNotice);
    _c = ["needed", "GPL-3.0", "GPL-4.0", false] call EEM_fnc_licenceNotice;
    _d = !(["needed", "", "GPL-3.0", true] call EEM_fnc_licenceNotice);
    ["AT381.licenceNoticeOnce", _a && _b && _c && _d, format ["first=%1 notAgain=%2 newVersion=%3 busyNever=%4", _a, _b, _c, _d]] call EEM_fnc_atCheck;

    // AT382 - with the notice never seen, the autotest itself keeps it shut (it must not stand
    // between AT12 and its answer).
    _seenWas = [profileNamespace getVariable "EEM_licenceSeen"];
    profileNamespace setVariable ["EEM_licenceSeen", ""];
    _a = ["maybe", "autotest"] call EEM_fnc_licenceNotice;
    _b = isNull (findDisplay 313837);
    if (!_b) then { (findDisplay 313837) closeDisplay 2; };
    profileNamespace setVariable ["EEM_licenceSeen", _seenWas select 0];
    ["AT382.licenceNoticeNotInAutotest", (_a isEqualTo false) && _b, format ["opened=%1 noDisplay=%2", _a, _b]] call EEM_fnc_atCheck;

    // AT383 - the Addons window's actions do nothing when the window is closed.
    if (!isNull (uiNamespace getVariable ["EEM_addonsDisplay", displayNull])) then {
        ["AT383.addonsActClosed", false, "the Addons window is open", "the Addons window is open in this run"] call EEM_fnc_atCheck;
    } else {
        _a = ["toggle"] call EEM_fnc_addonsAct;
        _b = ["trust"] call EEM_fnc_addonsAct;
        ["AT383.addonsActClosed", (_a isEqualTo false) && (_b isEqualTo false), format ["toggle=%1 trust=%2", _a, _b]] call EEM_fnc_atCheck;
    };

    // AT384 - the extension knows the addons folder (read only: the case lists nothing and unpacks nothing).
    _res = "EEM" callExtension ["addons.dir", []];
    _dir = "";
    if ((_res isEqualType []) && {(count _res) > 0}) then { _dir = _res select 0; };
    // An older DLL answers its usage line to a command it does not know: that is a SKIP, not a FAIL.
    // A path starts with a drive letter, a colon and a backslash (58, 92, compared as numbers: a
    // backslash just before a closing quote is a form the engine refuses, AGENTS.md 4.3).
    if ((_dir == "") || {!((toArray (_dir select [1, 2])) isEqualTo [58, 92])}) then {
        ["AT384.addonsDirFromExtension", false, format ["answer=%1", _dir select [0, 60]], "the extension does not know addons.* (rebuild the DLL)"] call EEM_fnc_atCheck;
    } else {
        _ok = ((toLower _dir) find "\eem\addons") == ((count _dir) - 11);
        ["AT384.addonsDirFromExtension", _ok, format ["dir=%1", _dir]] call EEM_fnc_atCheck;
    };
