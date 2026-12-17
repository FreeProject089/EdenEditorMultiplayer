    // The rows of the Addons window, from what the extension found on disk and what this game loaded.
    //   [answer, loadedDirs, compatRows] call EEM_fnc_addonRows  ->  [row, ...]
    // answer:     the JSON object of addons.status "done|..." (keys rows, add, hasAdd), parsed
    // loadedDirs: the folder names of the mods this game runs, lower case (getLoadedModsInfo, last part)
    // compatRows: EEM_fnc_compatList rows, each with a "trusted" flag added by the caller (fn_addonTrust)
    // row: HashMap folder, name, version, authors (text), official, state, reason, sheet, code, needsYes,
    //      isNew, line (the list text), detail (lines for the detail text, joined with a line feed).
    // state: "refused" (reason says why) | "restart" (valid, not loaded: Arma must start again with it)
    //        | "loaded" | "waitYes" (loaded, its code waits for this PC's yes) | "off" (switched off here)
    //        | "official" (ships with EEM). Pure, so the autotest feeds it made-up answers (AT377-AT379).
    // Locals up front, one expression per line (AGENTS.md 4.15).
    //   ["reason", code] call EEM_fnc_addonRows  ->  the refusal in words (also for the add line)
    // Keys are written out whole so tools/i18n.test.mjs sees each one used.
    private _reasons = createHashMapFromArray [
        ["not-found", "addons.reason.not-found"], ["not-addon", "addons.reason.not-addon"], ["is-eem", "addons.reason.is-eem"],
        ["too-large", "addons.reason.too-large"], ["bad-zip", "addons.reason.bad-zip"], ["unsafe-name", "addons.reason.unsafe-name"],
        ["exists", "addons.reason.exists"], ["link", "addons.reason.link"], ["bad-name", "addons.reason.bad-name"], ["io", "addons.reason.io"]
    ];
    private _states = createHashMapFromArray [
        ["refused", "addons.state.refused"], ["restart", "addons.state.restart"], ["loaded", "addons.state.loaded"],
        ["waitYes", "addons.state.waitYes"], ["off", "addons.state.off"], ["official", "addons.state.official"]
    ];
    if (((count _this) == 2) && {(_this select 0) isEqualTo "reason"}) exitWith { [(_reasons getOrDefault [(_this select 1), "addons.reason.io"])] call EEM_fnc_tr };
    if ((count _this) < 3) exitWith { diag_log "[EEM] addonRows: needs [answer, loadedDirs, compatRows]"; [] };
    private _ans = _this select 0;
    private _dirs = _this select 1;
    private _crows = _this select 2;
    private _out = [];
    private _list = [];
    private _r = createHashMap;
    private _row = createHashMap;
    private _folder = "";
    private _name = "";
    private _ver = "";
    private _auth = "";
    private _state = "";
    private _reason = "";
    private _match = createHashMap;
    private _id = "";
    private _det = [];
    private _st = "";
    private _usedSheets = [];
    if (!(_ans isEqualType createHashMap)) then { _ans = createHashMap; };
    if (!(_dirs isEqualType [])) then { _dirs = []; };
    if (!(_crows isEqualType [])) then { _crows = []; };
    _list = _ans getOrDefault ["rows", []];
    if (!(_list isEqualType [])) then { _list = []; };
    {
        _r = _x;
        if (_r isEqualType createHashMap) then {
            _folder = _r getOrDefault ["folder", ""];
            _name = _r getOrDefault ["name", ""];
            if (!(_name isEqualType "") || {_name == ""}) then { _name = _folder; };
            _ver = _r getOrDefault ["version", ""];
            if (!(_ver isEqualType "")) then { _ver = ""; };
            _auth = (((_r getOrDefault ["authors", []]) select { _x isEqualType "" }) joinString ", ");
            _id = toLower (_r getOrDefault ["id", ""]);
            // The sheet this folder brought in, when it is loaded: same id, same mod folder, or same name.
            _match = createHashMap;
            {
                if ((_x isEqualType createHashMap) && {!((_x getOrDefault ["official", false]) isEqualTo true)} && {(count _match) == 0}) then {
                    if (((_id != "") && {(toLower (_x getOrDefault ["id", ""])) isEqualTo _id}) || {(toLower (_x getOrDefault ["mod", ""])) isEqualTo (toLower _folder)} || {(toLower (_x getOrDefault ["name", ""])) isEqualTo (toLower _name)}) then { _match = _x; };
                };
            } forEach _crows;
            _reason = _r getOrDefault ["reason", ""];
            _state = "restart";
            if (!((_r getOrDefault ["ok", false]) isEqualTo true)) then {
                _state = "refused";
            } else {
                if (((_r getOrDefault ["onLine", false]) isEqualTo true) || {(toLower _folder) in _dirs} || {(count _match) > 0}) then {
                    _state = "loaded";
                    if ((count _match) > 0) then {
                        if (!((_match getOrDefault ["enabled", true]) isEqualTo true)) then { _state = "off"; };
                        if ((_state == "loaded") && {(_match getOrDefault ["carriesCode", false]) isEqualTo true} && {!((_match getOrDefault ["reviewed", false]) isEqualTo true)} && {!((_match getOrDefault ["trusted", false]) isEqualTo true)}) then { _state = "waitYes"; };
                        _usedSheets pushBack (_match getOrDefault ["id", ""]);
                    };
                };
            };
            _det = [];
            if (_auth != "") then { _det pushBack (["addons.detail.by", _auth] call EEM_fnc_tr); } else { _det pushBack (["addons.detail.noAuthor"] call EEM_fnc_tr); };
            if (_state == "refused") then { _det pushBack ([(_reasons getOrDefault [_reason, "addons.reason.io"])] call EEM_fnc_tr); };
            if (_state == "restart") then { _det pushBack (["addons.detail.restart", _ans getOrDefault ["dir", ""], _folder] call EEM_fnc_tr); };
            if (_state == "waitYes") then { _det pushBack (["addons.detail.waitYes"] call EEM_fnc_tr); };
            if ((_r getOrDefault ["code", false]) isEqualTo true) then { _det pushBack (["addons.detail.code"] call EEM_fnc_tr); };
            _st = [(_states get _state)] call EEM_fnc_tr;
            _row = createHashMapFromArray [
                ["folder", _folder], ["name", _name], ["version", _ver], ["authors", _auth], ["official", false], ["state", _state],
                ["reason", _reason], ["sheet", _match getOrDefault ["id", ""]], ["code", (_r getOrDefault ["code", false]) isEqualTo true],
                ["needsYes", _state == "waitYes"], ["isNew", (_r getOrDefault ["new", false]) isEqualTo true],
                ["line", (["addons.line", _name, _ver, _st] call EEM_fnc_tr)], ["detail", _det joinString (toString [10])]
            ];
            _out pushBack _row;
        };
    } forEach _list;
    // Sheets this game loaded from somewhere else (a Workshop mod with its own CfgEEMCompat, a
    // folder outside the addons folder): listed too, or their code could never get this PC's yes.
    {
        if ((_x isEqualType createHashMap) && {!((_x getOrDefault ["official", false]) isEqualTo true)} && {!((_x getOrDefault ["id", ""]) in _usedSheets)} && {(_x getOrDefault ["sheet", "x"]) != ""}) then {
            _state = "loaded";
            if (!((_x getOrDefault ["enabled", true]) isEqualTo true)) then { _state = "off"; };
            if ((_state == "loaded") && {(_x getOrDefault ["carriesCode", false]) isEqualTo true} && {!((_x getOrDefault ["reviewed", false]) isEqualTo true)} && {!((_x getOrDefault ["trusted", false]) isEqualTo true)}) then { _state = "waitYes"; };
            _st = [(_states get _state)] call EEM_fnc_tr;
            _name = _x getOrDefault ["name", ""];
            if (!(_name isEqualType "") || {_name == ""}) then { _name = _x getOrDefault ["id", "?"]; };
            _ver = _x getOrDefault ["version", ""];
            if (!(_ver isEqualType "")) then { _ver = ""; };
            _det = [(["addons.detail.noAuthor"] call EEM_fnc_tr)];
            if (_state == "waitYes") then { _det pushBack (["addons.detail.waitYes"] call EEM_fnc_tr); };
            _out pushBack (createHashMapFromArray [
                ["folder", ""], ["name", _name], ["version", _ver], ["authors", ""], ["official", false], ["state", _state], ["reason", ""],
                ["sheet", _x getOrDefault ["id", ""]], ["code", (_x getOrDefault ["carriesCode", false]) isEqualTo true], ["needsYes", _state == "waitYes"], ["isNew", false],
                ["line", (["addons.line", _name, _ver, _st] call EEM_fnc_tr)], ["detail", _det joinString (toString [10])]
            ]);
        };
    } forEach _crows;
    // The official addons, packed with EEM: listed after, each with its mod's state.
    {
        if ((_x isEqualType createHashMap) && {(_x getOrDefault ["official", false]) isEqualTo true} && {!((_x getOrDefault ["id", ""]) in _usedSheets)}) then {
            _state = ["official", "off"] select (!((_x getOrDefault ["enabled", true]) isEqualTo true));
            _st = [(_states get _state)] call EEM_fnc_tr;
            _name = _x getOrDefault ["name", ""];
            if (!(_name isEqualType "") || {_name == ""}) then { _name = _x getOrDefault ["id", "?"]; };
            _ver = _x getOrDefault ["version", ""];
            if (!(_ver isEqualType "")) then { _ver = ""; };
            _out pushBack (createHashMapFromArray [
                ["folder", ""], ["name", _name], ["version", _ver], ["authors", "EEM"], ["official", true], ["state", _state], ["reason", ""],
                ["sheet", _x getOrDefault ["id", ""]], ["code", (_x getOrDefault ["carriesCode", false]) isEqualTo true], ["needsYes", false], ["isNew", false],
                ["line", (["addons.line", _name, _ver, _st] call EEM_fnc_tr)], ["detail", (["addons.detail.official"] call EEM_fnc_tr)]
            ]);
        };
    } forEach _crows;
    _out
