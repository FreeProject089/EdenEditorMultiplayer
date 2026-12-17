    // KeyDown and KeyUp of Eden's display 313 (fn_keysDock "hook" installs both): EEM's shortcuts.
    //   [display, dik, shift, ctrl, alt] call EEM_fnc_keyDown  ->  true when EEM took the key
    //   ["up"] call EEM_fnc_keyDown                             ->  false (KeyUp: the held key is let go)
    // Order: a Settings row waiting for keys takes every key (fn_keysDock "key"); a key typed in an
    // edit box is text, never a shortcut; then the table of fn_keys says which action, if any.
    // Returning true keeps the key from Eden, so a key EEM uses does not also run Eden's entry.
    if ((count _this) == 1) exitWith {
        // A held key repeats KeyDown many times a second; the action runs once per press.
        uiNamespace setVariable ["EEM_keysHeld", []];
        false
    };
    if ((count _this) < 5) exitWith { diag_log text format ["[EEM] keyDown: needs [display, key, shift, ctrl, alt], got %1", _this]; false };
    private _d = _this select 0;
    private _dik = _this select 1;
    private _sh = (_this select 2) isEqualTo true;
    private _ct = (_this select 3) isEqualTo true;
    private _al = (_this select 4) isEqualTo true;
    private _code = ["code", [_dik, _sh, _ct, _al]] call EEM_fnc_keys;
    private _isMod = _dik in [29, 157, 42, 54, 56, 184, 219, 220, 221];
    private _held = uiNamespace getVariable ["EEM_keysHeld", []];
    // Still held: KeyDown repeats every few tens of ms after a first delay of up to 1 s (Windows'
    // keyboard setting). A key EEM took (a shortcut, or a key of the capture below) keeps being
    // EEM's while held, so a held Delete that just cleared a shortcut never deletes in Eden.
    // The 1.2 s also forgets a key whose KeyUp was lost to another window.
    if ((!_isMod) && {_held isEqualType []} && {(count _held) == 2} && {(_held select 0) isEqualTo _code} && {(diag_tickTime - (_held select 1)) < 1.2}) exitWith {
        uiNamespace setVariable ["EEM_keysHeld", [_code, diag_tickTime]];
        true
    };
    private _cap = uiNamespace getVariable ["EEM_keysCapture", []];
    if (!(_cap isEqualType [])) then { _cap = []; };
    // A capture left waiting (the person clicked a row and walked away) ends after 30 s.
    if (((count _cap) == 2) && {(diag_tickTime - (_cap select 1)) > 30}) then {
        ["cancel"] call EEM_fnc_keysDock;
        _cap = [];
    };
    if ((count _cap) == 2) exitWith {
        if (!_isMod) then { uiNamespace setVariable ["EEM_keysHeld", [_code, diag_tickTime]]; };
        ["key", _cap select 0, _dik, _code, (_sh || _ct || _al)] call EEM_fnc_keysDock
    };
    // A modifier on its own is never a shortcut: wait for the key that comes with it.
    if (_isMod) exitWith { false };
    private _f = controlNull;
    if (!isNull _d) then { _f = focusedCtrl _d; };
    if ((!isNull _f) && {(["typing", ctrlType _f] call EEM_fnc_keys)}) exitWith { false };
    private _id = ["find", _code] call EEM_fnc_keys;
    if (_id == "") exitWith { false };
    uiNamespace setVariable ["EEM_keysHeld", [_code, diag_tickTime]];
    ["fire", _id] call EEM_fnc_keys;
    true
