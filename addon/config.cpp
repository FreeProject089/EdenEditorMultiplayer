class CfgPatches {
    class EEM {
        name = "Eden Editor Multiplayer";
        author = "EEM";
        // SINGLE SOURCE OF TRUTH. Must equal the server's EEM_VERSION
        // (server/src/protocol.ts): the join handshake reports this string and
        // the server rejects a mismatched MAJOR (docs/COMPAT.md). Bump both
        // together, or every client gets incompatible-eem.
        versionStr = "0.2.0";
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
        };
        class Snapshot {
            file = "\eem\functions";
            class getAttr {};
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
        };
        class Presence {
            file = "\eem\functions";
            class selectedAll {};
            class presenceTick {};
            class sendPresence {};
            class onPresenceState {};
            class drawPresence {};
            class shortId {};
        };
        class Locks {
            file = "\eem\functions";
            class lockRequest {};
            class lockRelease {};
            class onLockState {};
        };
        class Menu {
            file = "\eem\functions";
            class menuStatus {};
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
            class netPollTick {};
            class onNetFrame {};
            class dispatchMsg {};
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
class display3DEN {
    class Controls {
        class MenuStrip : ctrlMenuStrip {
            class Items {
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
                    action = "[] call EEM_fnc_menuStatus;";
                };
                class EEM_Connect {
                    text = "EEM Connect";
                    tooltip = "Ask the server for a session code, then join that session";
                    action = "[] call EEM_fnc_menuConnect;";
                };
                class EEM_Disconnect {
                    text = "EEM Disconnect";
                    tooltip = "Leave the session. Your local objects are kept; remote changes simply stop";
                    action = "[] call EEM_fnc_menuDisconnect;";
                };
                class EEM_UndoMine {
                    text = "Undo my last change";
                    tooltip = "Submit the inverse of your most recent change. Everyone sees it, and it is logged";
                    action = "[] call EEM_fnc_undoMyLast;";
                };
                class EEM_RedoMine {
                    text = "Redo my last change";
                    tooltip = "Re-submit a change you just undid";
                    action = "[] call EEM_fnc_redoMyLast;";
                };
                class EEM_SnapSave {
                    text = "EEM Save snapshot";
                    tooltip = "Store the current state on the server, for anyone in the session to restore later";
                    action = "[] call EEM_fnc_menuSaveSnapshot;";
                };
                // fn_menuSnapshots existed and worked, but nothing in the menu
                // called it: unreachable code that had a real job to do.
                class EEM_SnapList {
                    text = "EEM List snapshots";
                    tooltip = "Ask the server which snapshots it holds. The answer is written to the RPT, not to a window";
                    action = "[] call EEM_fnc_menuSnapshots;";
                };
                class EEM_SnapRestore {
                    text = "EEM Restore latest snapshot";
                    // Destructive: it replaces this mission with the server's.
                    // It now confirms on a second press instead of firing on a
                    // single misclick.
                    tooltip = "REPLACE this mission with the latest server snapshot. Asks for confirmation";
                    action = "[] call EEM_fnc_menuRestore;";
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
                    action = "[] call EEM_fnc_menuBranches;";
                };
                class EEM_BranchNew {
                    text = "EEM New branch";
                    tooltip = "Fork the current main head. Without a name, one is generated from your profile name";
                    action = "[] call EEM_fnc_menuBranchCreate;";
                };
                class EEM_BranchSwitch {
                    text = "EEM Switch branch (REBUILDS mission)";
                    // Without a name the old code fell back to the CURRENT
                    // branch, which rebuilt the whole mission in order to
                    // change nothing. It now requires a name and says so.
                    tooltip = "Rebuild this mission from another branch. Needs a branch name, and confirms first";
                    action = "[] call EEM_fnc_menuBranchSwitch;";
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
                    action = "[] call EEM_fnc_menuBranchMerge;";
                };
            };
        };
    };
};

// Control types used below. Declared ONCE, here: a second `class RscText;`
// makes the parser fail with ".RscText: Member already defined" and the whole
// addon stops loading, with the error only visible in the RPT long before Eden
// opens. It happened here on 2026-09-27.

// EEM dialog, rebuilt with three tabs: Join / Host / About.
//
// WHY TABS
// The previous dialog was one undifferentiated panel: a status block, a
// collaborator list, and four buttons that all did something unrelated to each
// other. "Undo mine" sat next to "Close" with the same weight, so nothing read
// as a primary action and nothing read as a place to go. Three tabs give each
// task its own surface and exactly one primary button per tab.
//
// THEME
// The colours below are the launcher's tokens, copied by hand because SQF
// cannot read CSS. Keep launcher/src/ui/launcher.css as the source of truth and
// change both together:
//   accent     #a3bf35 / strong #c3e04a / dim #6d8023
//   surfaces   bg0 #08090a  bg1 #101315  bg2 #171b1e  bg3 #21272b
//   text       fg0 #f2f4f5  fg1 #c2c9cd  fg2 #8b959b  fg3 #5d666b
//   semantic   ok #6fbf4a  warn #e0a83a  err #d9614e
//
// IDC CONTRACT
// ids are load-bearing; fn_menuOnLoad wires them and tools/check_dialog.cjs
// asserts they exist. Grouped by tab so a missing one is obvious:
//   10..19 shell / header      20..22 tabs
//   30..39 JOIN tab            40..49 HOST tab
//   50..59 ABOUT tab           60..69 footer
// The dialog is declared once, at the end of this file. Its control types are
// forward-declared there, next to the class that uses them: declaring a
// `class RscText;` twice makes the config parser fail with
// ".RscText: Member already defined" and the WHOLE addon stops loading, with
// the error only visible in the RPT ~20s before Eden opens. It happened here on
// 2026-09-27, so the forward declarations live in exactly one place.
// EEM dialog, rebuilt with three tabs: Join / Host / About, and rebuilt again
// for LEGIBILITY after the user reported it was unreadable (2026-09-27, with
// screenshots at 3440x1440).
//
// WHAT ACTUALLY WAS WRONG, from those screenshots:
//   1. Type scale 0.019/0.020 for labels. At this resolution that is not small,
//      it is unreadable. The scale now comes from theme/tokens.json and the
//      floor is asserted by tools/theme.test.mjs.
//   2. The About tab rendered its OWN SOURCE: the `` `n `` sequences and the
//      <color=...> tags appeared literally, because ctrlSetStructuredText does
//      not interpret control sequences -- parseText compiles SQF, it does not
//      convert text escapes. fn_menuAbout now builds real rich text.
//   3. Roughly 0.14 of dead space at the bottom of every tab, so each panel read
//      as half-empty. The vertical budget below is explicit and accounted for.
//   4. Captions in text.fg3 on a dark surface: too little contrast to scan.
//
// ONE SOURCE OF TRUTH FOR STYLE
//   theme/tokens.json  ->  tools/gen_theme.cjs  ->  addon/functions/fn_themeColor.sqf
//                                             ->  launcher/src/ui/theme.css
// An Arma config cannot call SQF, so the colour arrays below are literal; that
// is the one duplication in the project and tools/theme.test.mjs fails if the two
// disagree.
//
// IDC CONTRACT
//   10-19 shell/header   20-22 tabs
//   30-39 + 79 JOIN      40-49 + 60-63 HOST
//   50-53 ABOUT          70-77 footer
// tools/check_dialog.cjs derives the button set from these classes, so a dead
// button fails the check instead of waiting for a user to report it.
// EEM dialog, rebuilt with three tabs: Join / Host / About, and rebuilt again
// for LEGIBILITY after the user reported it was unreadable (2026-09-27, with
// screenshots at 3440x1440).
//
// WHAT ACTUALLY WAS WRONG, from those screenshots:
//   1. Type scale 0.019/0.020 for labels. At this resolution that is not small,
//      it is unreadable. The scale now comes from theme/tokens.json and the
//      floor is asserted by tools/theme.test.mjs.
//   2. The About tab rendered its OWN SOURCE: the `` `n `` sequences and the
//      <color=...> tags appeared literally, because ctrlSetStructuredText does
//      not interpret control sequences -- parseText compiles SQF, it does not
//      convert text escapes. fn_menuAbout now builds real rich text.
//   3. Roughly 0.14 of dead space at the bottom of every tab, so each panel read
//      as half-empty. The vertical budget below is explicit and accounted for.
//   4. Captions in text.fg3 on a dark surface: too little contrast to scan.
//
// ONE SOURCE OF TRUTH FOR STYLE
//   theme/tokens.json  ->  tools/gen_theme.cjs  ->  addon/functions/fn_themeColor.sqf
//                                             ->  launcher/src/ui/theme.css
// An Arma config cannot call SQF, so the colour arrays below are literal; that
// is the one duplication in the project and tools/theme.test.mjs fails if the two
// disagree.
//
// IDC CONTRACT
//   10-19 shell/header   20-22 tabs
//   30-39 + 79 JOIN      40-49 + 60-63 HOST
//   50-53 ABOUT          70-77 footer
// tools/check_dialog.cjs derives the button set from these classes, so a dead
// button fails the check instead of waiting for a user to report it.
class RscText;
class RscButton;
class RscEdit;
class RscListBox;
class RscDisplayEEM {
    idd = 313831;
    movingEnable = 1;
        onLoad = "[] call EEM_fnc_menuOnLoad;";
        // The display's own onUnload, and this is the fix for the bug that made
        // every screenshot of this dialog look like a failure.
        //
        // fn_menuOnLoad guards itself with EEM_menuInitialised so a dialog
        // opened by the addon is not initialised twice. fn_menuClose cleared that
        // flag - but only when the CLOSE BUTTON was pressed. Escape, a script
        // calling ctrlClose, or the autotest closing the display all left the
        // flag set, so the next open returned early: nothing localised, nothing
        // wired, no tab selected, every control visible at its config default.
        // Two symptoms, one cause, both filed as "the visual is broken".
        //
        // This attribute had been MISSING since the panel removal: a line-slice
        // rewrite of config.cpp cut one line too many and took onUnload with it,
        // while the comment above it stayed and made the file look correct. AT20
        // reported "onUnload did not clear EEM_menuInitialised" and that is what
        // found it. The diag_log is there so the next person can tell "the
        // attribute is absent" from "the engine does not fire it" without
        // reading this comment and hoping.
        onUnload = "diag_log '[EEM] onUnload fired'; missionNamespace setVariable ['EEM_menuInitialised', false];";
    class Controls {
        // ONE SCREEN. That is the whole dialog.
        //
        // The five panels are gone - removed, not hidden behind a button. Every
        // screenshot since the dialog was rebuilt showed the same thing: six
        // panels drawn on top of each other over an unwired one. ctrlShow on 95
        // controls was the wrong tool, and every fix aimed at it (ownership
        // tables, idc checks, geometry checks, a runtime audit) was treating a
        // symptom of trying to make a container out of a flat list of flat
        // controls.
        //
        // Eden has no webview control, so a stylesheet cannot exist in this
        // display at any size. The web interface is the product; this is the
        // door to it. The status line stays because it is the one thing worth
        // reading without leaving the game, and Close stays because a dialog you
        // cannot close is a bug report.
        class EEM_Background : RscText {
            idc = 10;
            colorBackground[] = {0.063, 0.075, 0.082, 1};
            x = 0.300; y = 0.330; w = 0.400; h = 0.220;
        };
        class EEM_Header : RscText {
            idc = 11;
            colorBackground[] = {0.086, 0.102, 0.114, 1};
            x = 0.300; y = 0.333; w = 0.400; h = 0.050;
        };
        class EEM_Logo : RscText {
            idc = 15;
            colorText[] = {0.639, 0.749, 0.208, 1};
            text = "EEM";
            style = 1;
            sizeEx = 0.032;
            x = 0.316; y = 0.344; w = 0.080; h = 0.030;
        };
        class EEM_Title : RscText {
            idc = 12;
            colorText[] = {0.949, 0.957, 0.961, 1};
            text = "Eden Editor Multiplayer";
            style = 1;
            sizeEx = 0.026;
            x = 0.400; y = 0.346; w = 0.210; h = 0.030;
        };
        class EEM_Led : RscText {
            idc = 13;
            colorBackground[] = {0.365, 0.4, 0.42, 1};
            r = 6;
            x = 0.612; y = 0.351; w = 0.024; h = 0.018;
        };
        class EEM_Status : RscText {
            idc = 14;
            colorText[] = {0.545, 0.584, 0.608, 1};
            text = "OFFLINE";
            style = 1;
            align = "right";
            sizeEx = 0.023;
            x = 0.624; y = 0.347; w = 0.058; h = 0.026;
        };
        class EEM_Accent : RscText {
            idc = 19;
            colorBackground[] = {0.639, 0.749, 0.208, 1};
            x = 0.300; y = 0.3830; w = 0.400; h = 0.0045;
        };
        class EEM_Hint : RscText {
            idc = 98;
            text = "The full interface opens in your browser: sessions, branches, snapshots, activity.";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.021;
            x = 0.316; y = 0.402; w = 0.368; h = 0.044;
        };
        class EEM_WebUi : RscButton {
            idc = 96;
            text = "OPEN CONTROL WINDOW";
            colorBackground[] = {0.639, 0.749, 0.208, 1};
            colorFocused[] = {0.765, 0.878, 0.290, 1};
            colorPressed[] = {0.427, 0.502, 0.141, 1};
            colorText[] = {0.051, 0.063, 0.020, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.028;
            x = 0.340; y = 0.4620; w = 0.320; h = 0.0560;
        };
        class EEM_Close : RscButton {
            idc = 74;
            text = "Close";
            colorBackground[] = {0.086, 0.102, 0.114, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.340; y = 0.5300; w = 0.320; h = 0.0360;
        };
    };
};
