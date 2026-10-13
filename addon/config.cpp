class CfgPatches {
    class EEM {
        name = "Eden Editor Multiplayer";
        author = "EEM";
        // SINGLE SOURCE OF TRUTH. Must equal the server's EEM_VERSION
        // (server/src/protocol.ts): the join handshake reports this string and
        // the server rejects a mismatched MAJOR (docs/COMPAT.md). Bump both
        // together, or every client gets incompatible-eem.
        versionStr = "0.3.0";
        requiredVersion = 2.22;
        requiredAddons[] = {"3DEN"}; // per Eden Editor: Modding guide â€” load after the 3DEN addon
        is3DENmod = 1; // marks missions saved with this editor mod (warns on unmodded Eden)
        units[] = {};
        weapons[] = {};
    };
};

class CfgFunctions {
    class EEM {
        // One class per function (engine-managed globals: resolvable from
        // every scope â€” scheduled spawns, display EHs, menu actions).
        // ENGINE-VERIFIED 2026-09-27: manual `call compile` assignment files
        // only define scope-local globals, which silently breaks spawns/EHs.
        class Core {
            file = "\eem\functions";
            class preInit { preInit = 1; };
            class preStart { preStart = 1; };
        };
        class Identity {
            file = "\eem\functions";
            class newUuid {};
            class registerEntity {};
            class forgetEntity {};
            class uuidOfEden {};
            class edenOfUuid {};
            class rebuildIdentityFromSnapshot {};
            class dumpOfUuid {};
            class kindAt {};
            class resetSessionState {};
            class baselineSet {};
        };
        class Snapshot {
            file = "\eem\functions";
            class getAttr {};
            class attrOr {};
            class hashEntity {};
            class resolveEnt {};
            class snapshotLocal {};
            class milliStr {};
            class djb2hex {};
            class stateDigest {};
        };
        class Capture {
            file = "\eem\functions";
            class captureOnHistory {};
            class captureTick {};
            class captureDiff {};
            class makeCreateOp {};
            class makeUpdateOps {};
            class makeDeleteOp {};
            class makeConnOp {};
            class makeMissionOp {};
            class captureConns {};
            class captureMission {};
            class resolveAny {};
            class entAlive {};
            class edenAny {};
            class extSpec {};
            class extValid {};
            class groupAttrRead {};
            class extRead {};
            class extWrite {};
            class setAttrAny {};
            class unitGroup {};
            class groupPending {};
            class groupMark {};
            class hashAny {};
            class connRaw {};
            class kindOfUuid {};
            class groupAdopt {};
            class groupMaterialize {};
            class groupSweep {};
            class createWaypoint {};
            class swapPairs {};
            class coalesceSwaps {};
            class applyCreateWaypoint {};
            class applyCreateGroup {};
            class connKey {};
            class connKeys {};
            class connRebase {};
            class missionAttrList {};
            class missionAttrSnap {};
            class newOpId {};
        };
        class Apply {
            file = "\eem\functions";
            class applyRemoteOp {};
            class applySingle {};
            class applyDispatch {};
            class drainInbox {};
            class onSessionState {};
            class applyCreate {};
            class applyDelete {};
            class applyTransform {};
            class applyAttribute {};
            class applyType {};
            class applyConnAdd {};
            class applyConnRemove {};
            class applyMissionAttr {};
            class restoreSnapshot {};
            class setAttrSafe {};
            class applyOrdered {};
            class applyBusy {};
            class attrAllowed {};
            class replayParked {};
        };
        class Presence {
            file = "\eem\functions";
            class selectedAll {};
            class presenceTick {};
            class sendPresence {};
            class onPresenceState {};
            class drawPresence {};
            class drawGhosts {};
            class liveMsg {};
            class liveSend {};
            class liveEnd {};
            class liveTick {};
            class liveItem {};
            class liveSweep {};
            class onLiveState {};
            class shortId {};
        };
        class Locks {
            file = "\eem\functions";
            class lockRequest {};
            class lockRelease {};
            class onLockState {};
            class lockSweep {};
            class lockWarn {};
            class onOverridden {};
        };
        // Desync auto-heal: per-entity digests, repair only what differs.
        class Heal {
            file = "\eem\functions";
            class healStart {};
            class healOnDigests {};
            class healOnEntities {};
            class healApplyEntity {};
            class healFinish {};
            class healLine {};
            class healLocal {};
        };
        // Live view of the other Eden users, missing content, terrain check and
        // the SQF entry points behind the in-game panel (K1-K6).
        class Collab {
            file = "\eem\functions";
            class colorParse {};
            class colorToHex {};
            class colorIsHex {};
            class classRoot {};
            class classAvailable {};
            class classMod {};
            class requiredMods {};
            class missingPark {};
            class missingHas {};
            class missingDrop {};
            class missingApply {};
            class missingSummary {};
            class missingNotify {};
            class missingMaterialize {};
            class worldCheck {};
            class worldRefuse {};
            class joinMsg {};
            class activityNote {};
            class activityFlush {};
            class frustum {};
            class peerItem {};
            class presenceBuild {};
            class presenceMsg {};
            class diffSummary {};
        };
        class Actions {
            file = "\eem\functions";
            class actOk {};
            class actErr {};
            class actArg {};
            class actGuard {};
            class actSid {};
            class actSend {};
            class actReqId {};
            class actValidName {};
            class actLobbyCreate {};
            class actLobbyJoin {};
            class actLobbyLeave {};
            class actBranchCreate {};
            class actBranchSwitch {};
            class actBranchMerge {};
            class actBranchDelete {};
            class actSnapshotSave {};
            class actSnapshotList {};
            class actSnapshotRestore {};
            class actSnapshotDiff {};
            class saveName {};
            class saveSqm {};
            class saveBackup {};
            class saveList {};
            class saveRestore {};
            class backupCapture {};
            class backupPad {};
            class backupNow {};
            class backupStart {};
            class actIdentitySet {};
            class actPrefsSet {};
            class actServerSet {};
            class actContentMissing {};
            class actConsoleOpen {};
        };
        class Menu {
            file = "\eem\functions";
            class menuStatus {};
            class menuOpen {};
            class menuUndo {};
            class menuRedo {};
            class perfNote {};
            class menuRefresh {};
            class menuOnLoad {};
            class menuWire {};
            class menuArm {};
              class menuTab {};






              // Re-reports the terrain so a host who changes map after creating
              // the room does not leave the lobby list claiming the old one.
              class lobbyReportMap {};
              class openWebUi {};

            class menuOpenDocs {};
            class menuCopyInfo {};



    class colorHex {};

    // Console-facing, not panel-facing: these are called from the Eden console
    // ("[] call EEM_fnc_menuBranchMerge with (name)"), so removing the dialog
    // did NOT remove them. They survived a first pass that assumed otherwise.
    class undoMyLast {};
    class redoMyLast {};
    class batchTail {};
    class menuBranchCreate {};
    class menuBranchSwitch {};
    class menuBranchMerge {};
    class menuSaveSnapshot {};
    class menuVerify {};
    class menuClose {};



            class tr {};
            class menuLocalize {};
            class menuConnect {};
            class menuDisconnect {};
            class menuReconnect {};

            class menuRestore {};

            class menuSnapshots {};
            // Notification (BIS_fnc_3DENNotification, visible in Eden unlike
            // systemChat) and the hide/restore of the Eden icons and lines
            // behind the window.
            class menuSay {};
            class menuScene {};
        };
        // The in-game HTML panel (addon/ui/panel.html). See docs/3DEN_API_AUDIT.md
        // for what is verified and what is waiting for an engine run.
        class Panel {
            file = "\eem\functions";
            class panelInit {};
            class panelRecv {};
            class panelCall {};
            class panelPush {};
            class panelWheel {};
            class panelResolve {};
            class panelTap {};
            class panelFallback {};
            class panelJoin {};
            class panelHost {};
            class panelInfo {};
            class panelColor {};
            class panelAct {};
            class panelGoto {};
        };
        class Undo {
            file = "\eem\functions";
            class invertOp {};


            class submitInverse {};
        };
        // Phase 12: git-like history (docs/BRANCHES.md). Server + protocol
        // side is done and tested; this is the Eden client plumbing.
        class Git {
            file = "\eem\functions";
            class sendCtrl {};
            class menuBranches {};



        };
        // Extension diagnosis and the main-menu entry (outside Eden).
        class Main {
            file = "\eem\functions";
            class extState {};
            class extProbe {};
            class mainButton {};
            class mainOpen {};
            class mainStart {};
            class mainStop {};
            class intentEden {};
            class intentEdenNext {};
            class welcomePlan {};
            class intentEdenPick {};
            class intentWorld {};
            class intentWorldPlan {};
            class edenLeave {};
            class stateNotify {};
        };
        // GENERATED from theme/tokens.json by tools/gen_theme.cjs
        class Theme {
            file = "\eem\functions";
            class themeColor {};
        };
        class Json {
            file = "\eem\functions";
            class jsonEscape {};
            class jpSkipWs {};
            class jpPeek {};
            class jpNext {};
            class jpHexVal {};
            class jpString {};
            class jpNumber {};
            class jpLiteral {};
            class jpValue {};
            class jpObject {};
            class jpArray {};
            class jsonParse {};
        };
        class Net {
            file = "\eem\functions";
            class opToJson {};
            class hashToJson {};
            class valToJson {};
            class msgToJson {};
            class sendOp {};
            class extCall {};
            class requestSync {};
            class requestSnapshot {};
            class sendVerify {};
            class netConnect {};
            class connectArgs {};
            class netPollTick {};
            class onNetFrame {};
            class dispatchMsg {};
            class fragFeed {};
            class fragSweep {};
            class myName {};
            class resumeStore {};
            class identityAttach {};
            class pump {};
            class clientId {};
            class serverUrl {};
            class urlValid {};
            class intentClean {};
            class intentParse {};
            class intentRead {};
            class intentApply {};
            class intentPoll {};
            class extWsState {};
        };
        class Test {
            file = "\eem\functions";
            class atStep {};
            class atCheck {};
            class autotest {};
            class atPos {};
        };
    };
};

class Cfg3DEN {
    class EventHandlers {
        class EEM {
            init = "call compile preprocessFileLineNumbers '\eem\scripts\init3DEN.sqf'";
        };
    };
};

// Sync menu: Tools section (per Eden Editor: Configuring Menu Bar guide).
// += extends the inherited arrays; class names are EEM_-tagged.
class ctrlMenuStrip;
class ctrlControlsGroupNoScrollbars;
class ctrlButtonToolbar;
class display3DEN {
    class Controls {
        // Toolbar button with the EEM logo, in the free strip right of the Mission
        // group (that group ends at 33.5 units; Help sits at the far right).
        class Toolbar : ctrlControlsGroupNoScrollbars {
            class Controls {
                class EEM_ToolbarOpen : ctrlButtonToolbar {
                    idc = 313840;
                    action = "['status'] call EEM_fnc_menuOpen;";
                    text = "\eem\data\logo_ca.paa";
                    tooltip = "Open the EEM panel (Ctrl+Shift+E)";
                    x = "34.5 * (5 * (pixelW * pixelGrid * 0.50))";
                    y = "1 * (pixelH * pixelGrid * 0.50)";
                    w = "5 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                };
            };
        };
        class MenuStrip : ctrlMenuStrip {
            class Items {
                // Own top-level menu next to File, Edit, ... Help.
                items[] += { "EEM_Top" };
                class EEM_Top {
                    text = "EEM";
                    tooltip = "Eden Multiplayer";
                    items[] = { "EEM_OpenPanel", "EEM_Folder" };
                };
                class EEM_OpenPanel {
                    text = "Open EEM";
                    tooltip = "Open the EEM panel";
                    shortcuts[] = { 1554 }; // INPUT_CTRL_OFFSET 512 + INPUT_SHIFT_OFFSET 1024 + DIK_E 0x12
                    opensNewWindow = 1;
                    action = "['status'] call EEM_fnc_menuOpen;";
                };
                class Tools {
                    items[] += { "EEM_Folder" };
                };
                class EEM_Folder {
                    text = "Eden Multiplayer (EEM)";
                    // Grouped into 3 submenus, because a flat list of 13 entries
                    // is unreadable. This line also hid a real bug: the branch
                    // entries below were DECLARED but never listed here, so the
                    // whole of Phase 12 was unreachable from the UI
                    // (docs/BRANCHES.md). Every name here must resolve, or the
                    // whole config fails to load.
                    items[] = { "EEM_Status", "EEM_Connect", "EEM_Disconnect", "EEM_History", "EEM_Snapshots", "EEM_Branches" };
                };
                // ctrlMenuStrip supports one nesting level of submenu, which is
                // what the base game relies on. Grouping is what makes the menu
                // readable at 6 items instead of 13.
                class EEM_History {
                    text = "History";
                    tooltip = "Undo and redo of your own changes, plus a sync integrity check";
                    items[] = { "EEM_UndoMine", "EEM_RedoMine", "EEM_Verify" };
                };
                class EEM_Snapshots {
                    text = "Snapshots";
                    tooltip = "Server-side restore points, shared by the whole session";
                    items[] = { "EEM_SnapSave", "EEM_SnapList", "EEM_SnapRestore" };
                };
                class EEM_Branches {
                    text = "Branches";
                    tooltip = "Git-like parallel history (docs/BRANCHES.md). Switch and merge REBUILD the mission, so both confirm first";
                    items[] = { "EEM_BranchList", "EEM_BranchNew", "EEM_BranchSwitch", "EEM_BranchMerge" };
                };
                class EEM_Status {
                    text = "EEM Sync status...";
                    tooltip = "Open the EEM panel: session, collaborators and the action buttons";
                    opensNewWindow = 1;
                    action = "['status'] call EEM_fnc_menuOpen;";
                };
                class EEM_Connect {
                    text = "EEM Connect";
                    tooltip = "Ask the server for a session code, then join that session";
                    action = "['sessions', 'connect'] call EEM_fnc_menuOpen;";
                };
                class EEM_Disconnect {
                    text = "EEM Disconnect";
                    tooltip = "Leave the session. Your local objects are kept; remote changes simply stop";
                    action = "['sessions', 'disconnect'] call EEM_fnc_menuOpen;";
                };
                class EEM_UndoMine {
                    text = "Undo my last change";
                    tooltip = "Submit the inverse of your most recent change. Everyone sees it, and it is logged";
                    action = "[] call EEM_fnc_menuUndo;";
                };
                class EEM_RedoMine {
                    text = "Redo my last change";
                    tooltip = "Re-submit a change you just undid";
                    action = "[] call EEM_fnc_menuRedo;";
                };
                class EEM_SnapSave {
                    text = "EEM Save snapshot";
                    tooltip = "Store the current state on the server, for anyone in the session to restore later";
                    action = "['snapshots', 'save'] call EEM_fnc_menuOpen;";
                };
                // fn_menuSnapshots existed and worked, but nothing in the menu
                // called it: unreachable code that had a real job to do.
                class EEM_SnapList {
                    text = "EEM List snapshots";
                    tooltip = "Ask the server which snapshots it holds. The answer is written to the RPT, not to a window";
                    action = "['snapshots'] call EEM_fnc_menuOpen;";
                };
                class EEM_SnapRestore {
                    text = "EEM Restore latest snapshot";
                    // Destructive: it replaces this mission with the server's.
                    // It now confirms on a second press instead of firing on a
                    // single misclick.
                    tooltip = "REPLACE this mission with the latest server snapshot. Asks for confirmation";
                    action = "['snapshots', 'restore'] call EEM_fnc_menuOpen;";
                };
                class EEM_Verify {
                    text = "EEM Verify sync";
                    tooltip = "Compare the local state digest with the server's. Reports drift; changes nothing";
                    action = "[] call EEM_fnc_menuVerify;";
                };
                // Phase 12: git-like history (docs/BRANCHES.md). Branch
                // switch REBUILDS the mission, so it is announced in the
                // tooltip rather than being a silent destructive action.
                class EEM_BranchList {
                    text = "EEM List branches / current";
                    tooltip = "Show the branch list; toggles: the first press queries the server, later presses print the answer";
                    action = "['git'] call EEM_fnc_menuOpen;";
                };
                class EEM_BranchNew {
                    text = "EEM New branch";
                    tooltip = "Fork the current main head. Without a name, one is generated from your profile name";
                    action = "['git', 'create'] call EEM_fnc_menuOpen;";
                };
                class EEM_BranchSwitch {
                    text = "EEM Switch branch (REBUILDS mission)";
                    // Without a name the old code fell back to the CURRENT
                    // branch, which rebuilt the whole mission in order to
                    // change nothing. It now requires a name and says so.
                    tooltip = "Rebuild this mission from another branch. Needs a branch name, and confirms first";
                    action = "['git', 'switch'] call EEM_fnc_menuOpen;";
                };
                class EEM_BranchMerge {
                    text = "EEM Merge branch into main";
                    // ENGINE-VERIFIED 2026-09-27: the config parser has no
                    // backslash escape. It reads a backslash as a string
                    // terminator and the whole addon fails to load, so keep
                    // this comment free of the sequence it warns about: the
                    // SQF rule eem-sqf-backslash-escape scans these files
                    // (security/semgrep-sqf.yml) and would otherwise fire on
                    // the very line documenting the bug.
                    tooltip = "Host/admin. Needs a branch name; optional strategy: ours (default), theirs, fail";
                    action = "['git', 'merge'] call EEM_fnc_menuOpen;";
                };
            };
        };
    };
};

// Web pages the in-game panel may load. WITHOUT THIS THE PAGE MAY RENDER AND
// NEVER BE ALLOWED TO CALL BACK.
//
// MEASURED 2026-09-29 (RPT arma3_x64_2026-09-29_18-27-39, docs/3DEN_API_AUDIT.md):
// every entry of allowedHTMLLoadURIs is compiled by the engine as a REGEX, with
// the glob star turned into ".*". A single backslash is a regex escape, so every
// single-backslash spelling failed with
//     Regex error on 'eem\ui\.*' err 'regex_error(error_escape)...'
// printed dozens of times (the bridge still worked, A3API was bound, so those
// entries were noise, not the gate). A config string does not unescape, so the
// two characters written here reach the regex as-is: a DOUBLED backslash in this
// file is one escaped, literal backslash for the regex. Forward slashes need no
// escape and are kept as the last spelling in case the engine compares the path
// in that form. Three entries, each valid as a regex, no more.
class CfgCommands {
    allowedHTMLLoadURIs[] += {
        "\\eem\\ui\\*",
        "eem\\ui\\*",
        "eem/ui/*"
    };
};

// Control types used below. Declared ONCE, here: a second `class RscText;`
// makes the parser fail with ".RscText: Member already defined" and the whole
// addon stops loading, with the error only visible in the RPT long before Eden
// opens. It happened here on 2026-09-27.
class RscText;
class RscButton;

// EEM window. TWO paths, chosen at run time, and that is the whole design.
//
//   WEB PATH (normal)   the backdrop (idc 9) and the web control (idc 200), and
//                       NOTHING else is visible. The page owns the whole chrome:
//                       brand, connection stamp, the close (X) button and Esc.
//                       Native chrome above the page duplicated the page's own
//                       header in two accent colours, so it is gone from here.
//   FALLBACK PATH       only when the page never says HELLO (fn_panelFallback):
//                       the web control is hidden and the native card is shown:
//                       frame 10, header 11, logo 15, title 12, LED 13, status
//                       14, accent rule 19, headline 98, detail 97, buttons 96
//                       (open control window), 95 (copy diagnostics), 74 (Close).
//
// fn_menuOnLoad hides the whole fallback group; fn_panelFallback shows exactly
// that list and hides the web control. They are never drawn together, which is
// what "no overlap" means, and tools/config_geometry.py checks it for 16:9 and
// 21:9. tools/check_dialog.cjs fails if a control belongs to neither path.
//
// GEOMETRY. The backdrop uses safeZoneXAbs / safeZoneWAbs so it covers the whole
// screen on any aspect ratio, and the web control is 90 % of the safe zone,
// centred. The fallback card keeps its old absolute numbers (it is a small
// centred card, and it was measured that way).
//
// IDC CONTRACT (tools/check_dialog.cjs derives its button list from the classes)
//    9 backdrop   10 frame     11 header    12 title     13 LED     14 status word
//   15 logo       19 accent    74 close     95 copy diagnostics
//   96 open control window     97 fallback detail        98 fallback headline
//  200 web panel
// (10..15, 19, 74, 95..98 are the FALLBACK group)
//
// COLOURS are the launcher tokens, literal because a config cannot call SQF;
// tools/theme.test.mjs fails if they drift from theme/tokens.json. The backdrop
// is tokens.acetate.table (#12140f), fully opaque so no Eden toolbar or panel shows through.
class RscDisplayEEM {
    idd = 313831;
    movingEnable = 0;
    // Belt and braces with the handlers fn_panelInit adds: this display must swallow the
    // mouse so Eden's 3D view never sees a click, a double click or a wheel turn.
    onMouseButtonDblClick = "true";
    onMouseZChanged = "true";
    // The display is handed to menuOnLoad as a parameter. findDisplay does NOT
    // resolve inside onLoad (AGENTS 4.11), so nothing here looks it up.
    onLoad = "[_this select 0] call EEM_fnc_menuOnLoad;";
    // Also the ONLY place the state is put back, so Escape, closeDisplay and a
    // script all restore it. (Clearing the guard only in the Close button was
    // the "second open does nothing" bug, AT20.) The scene call restores the
    // Eden icons and lines that menuOnLoad hid.
    onUnload = "diag_log '[EEM] onUnload fired'; uiNamespace setVariable ['EEM_lastUnload', diag_tickTime]; missionNamespace setVariable ['EEM_menuInitialised', false]; [false] call EEM_fnc_menuScene; [] call EEM_fnc_mainStop; uiNamespace setVariable ['EEM_panelCtrl', controlNull]; uiNamespace setVariable ['EEM_panelReady', false];";
    class Controls {
        class EEM_Dim : RscText {
            idc = 9;
            colorBackground[] = {0.071, 0.078, 0.059, 1};
            x = safeZoneXAbs - 0.2; y = safeZoneY - 0.5; w = safeZoneWAbs + 0.4; h = safeZoneH + 1;
        };
        // MOUSE CATCHER (idc 8). A full-screen, fully transparent button right above the
        // backdrop and below everything else. A click, a double-click or a wheel turn
        // that lands anywhere the page does not cover is consumed HERE instead of
        // reaching Eden's 3D view (a double click there opened Eden's "add unit" menu).
        // It is part of the web path, never hidden. Handlers: fn_menuWire (idc 8).
        class EEM_Catch : RscButton {
            idc = 8;
            text = "";
            style = 0;
            colorBackground[] = {0, 0, 0, 0};
            colorBackgroundActive[] = {0, 0, 0, 0};
            colorBackgroundDisabled[] = {0, 0, 0, 0};
            colorFocused[] = {0, 0, 0, 0};
            colorBorder[] = {0, 0, 0, 0};
            colorShadow[] = {0, 0, 0, 0};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            font = "RobotoCondensed";
            sizeEx = 0.024;
            soundEnter[] = {"", 0, 1};
            soundPush[] = {"", 0, 1};
            soundClick[] = {"", 0, 1};
            soundEscape[] = {"", 0, 1};
            x = safeZoneXAbs - 0.2; y = safeZoneY - 0.5; w = safeZoneWAbs + 0.4; h = safeZoneH + 1;
        };
        class EEM_Background : RscText {
            idc = 10;
            colorBackground[] = {0.063, 0.075, 0.082, 1};
            x = 0.140; y = 0.100; w = 0.720; h = 0.800;
        };
        class EEM_Header : RscText {
            idc = 11;
            colorBackground[] = {0.086, 0.102, 0.114, 1};
            x = 0.140; y = 0.100; w = 0.720; h = 0.052;
        };
        class EEM_Logo : RscText {
            idc = 15;
            colorText[] = {0.639, 0.749, 0.208, 1};
            text = "EEM";
            style = 1;
            sizeEx = 0.032;
            x = 0.155; y = 0.110; w = 0.070; h = 0.032;
        };
        class EEM_Title : RscText {
            idc = 12;
            colorText[] = {0.949, 0.957, 0.961, 1};
            text = "EEM Addon";
            style = 1;
            sizeEx = 0.026;
            x = 0.235; y = 0.111; w = 0.330; h = 0.030;
        };
        class EEM_Led : RscText {
            idc = 13;
            colorBackground[] = {0.365, 0.4, 0.42, 1};
            x = 0.705; y = 0.116; w = 0.014; h = 0.024;
        };
        class EEM_Status : RscText {
            idc = 14;
            colorText[] = {0.545, 0.584, 0.608, 1};
            text = "OFFLINE";
            style = 1;
            sizeEx = 0.023;
            x = 0.722; y = 0.112; w = 0.130; h = 0.028;
        };
        class EEM_Accent : RscText {
            idc = 19;
            colorBackground[] = {0.639, 0.749, 0.208, 1};
            x = 0.140; y = 0.152; w = 0.720; h = 0.004;
        };
        // ---- fallback body (hidden while the panel is healthy) -----------
        class EEM_Hint : RscText {
            idc = 98;
            text = "";
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 2;
            sizeEx = 0.030;
            x = 0.190; y = 0.300; w = 0.620; h = 0.050;
        };
        class EEM_Detail : RscText {
            idc = 97;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 18;
            sizeEx = 0.024;
            x = 0.190; y = 0.360; w = 0.620; h = 0.110;
        };
        class EEM_WebUi : RscButton {
            idc = 96;
            text = "OPEN CONTROL WINDOW";
            colorBackground[] = {0.639, 0.749, 0.208, 1};
            colorFocused[] = {0.765, 0.878, 0.290, 1};
            colorPressed[] = {0.427, 0.502, 0.141, 1};
            colorText[] = {0.051, 0.063, 0.020, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 2;
            font = "RobotoCondensed";
            sizeEx = 0.028;
            x = 0.300; y = 0.500; w = 0.400; h = 0.056;
        };
        class EEM_Copy : RscButton {
            idc = 95;
            text = "Copy diagnostics";
            colorBackground[] = {0.086, 0.102, 0.114, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 2;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.300; y = 0.570; w = 0.400; h = 0.044;
        };
        class EEM_Close : RscButton {
            idc = 74;
            text = "Close";
            colorBackground[] = {0.086, 0.102, 0.114, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 2;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.740; y = 0.846; w = 0.110; h = 0.044;
        };
        // The panel, LAST so it draws above everything else. `text = ""` and a
        // url= that the LoadFile in fn_panelInit repeats: the load is logged and
        // retried there. colorBackground matches the page's table colour so
        // there is no white flash before the first paint.
        class EEM_Web {
            idc = 200;
            type = 106;
            style = 0;
            x = safeZoneX + safeZoneW * 0.05;
            y = safeZoneY + safeZoneH * 0.05;
            w = safeZoneW * 0.9;
            h = safeZoneH * 0.9;
            url = "\eem\ui\panel.html";
            text = "";
            colorBackground[] = {0.071, 0.078, 0.059, 1};
            colorText[] = {1, 1, 1, 1};
            font = "RobotoCondensed";
            sizeEx = 0.03;
        };
    };
};
