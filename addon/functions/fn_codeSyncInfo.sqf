    // Everything a UI needs to show the "Sync init/code" setting (host switch, member note).
    //   call EEM_fnc_codeSyncInfo  ->  [on, known, canToggle, labelKey, tipKey, noteKey, shared, accepted]
    //     on         bool    scripts run here: the session shares them AND this PC accepted (EEM_allowInit)
    //     known      bool    the server has said it (EEM_allowInitKnown)
    //     canToggle  bool    this client is the host (only the host may change it)
    //     labelKey   string  i18n key of the switch label ("codeSync.label")
    //     tipKey     string  i18n key of the one-line explanation ("codeSync.tip")
    //     noteKey    string  i18n key of the note to show when it is off ("" when on)
    //     shared     bool    the session's allowInit (EEM_allowInitServer)
    //     accepted   bool    this PC accepted scripts for this server + session (fn_codeConsent)
    // To change it: [true | false] call EEM_fnc_codeSyncSet (host only; the server answers
    // every member with the new setting, fn_applySessionSettings).
    private _on = (missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true;
    private _known = (missionNamespace getVariable ["EEM_allowInitKnown", false]) isEqualTo true;
    private _host = (missionNamespace getVariable ["EEM_myRole", ""]) isEqualTo "host";
    private _note = "";
    private _shared = (missionNamespace getVariable ["EEM_allowInitServer", false]) isEqualTo true;
    private _acc = ["get"] call EEM_fnc_codeConsent;
    if (!_on) then { _note = ["msg.codeSyncOffMember", "msg.codeSyncOffHost"] select _host; };
    if ((!_on) && {_shared}) then { _note = "dock.code.keptOff"; };
    [_on, _known, _host, "codeSync.label", "codeSync.tip", _note, _shared, _acc]
