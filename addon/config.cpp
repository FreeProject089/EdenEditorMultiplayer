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
        requiredAddons[] = {"3DEN"}; // per Eden Editor: Modding guide — load after the 3DEN addon
        is3DENmod = 1; // marks missions saved with this editor mod (warns on unmodded Eden)
        units[] = {};
        weapons[] = {};
    };
};

class CfgFunctions {
    class EEM {
        // One class per function (engine-managed globals: resolvable from
        // every scope — scheduled spawns, display EHs, menu actions).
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
            class menuRequestLobbies {};
            class menuShowLobbies {};
            class menuJoinByCode {};
            class menuJoinSelected {};
            class menuSetVisibility {};
            class menuHostCreate {};
            class menuAbout {};
            class menuOpenDocs {};
            class menuCopyInfo {};
            class menuShowYou {};
            class menuApplyYou {};
            class colorPick {};
            class tr {};
            class menuLocalize {};
            class menuConnect {};
            class menuDisconnect {};
            class menuReconnect {};
            class menuSaveSnapshot {};
            class menuRestore {};
            class menuVerify {};
            class menuSnapshots {};
        };
        class Undo {
            file = "\eem\functions";
            class invertOp {};
            class undoMyLast {};
            class redoMyLast {};
            class submitInverse {};
        };
        // Phase 12: git-like history (docs/BRANCHES.md). Server + protocol
        // side is done and tested; this is the Eden client plumbing.
        class Git {
            file = "\eem\functions";
            class sendCtrl {};
            class menuBranches {};
            class menuBranchCreate {};
            class menuBranchSwitch {};
            class menuBranchMerge {};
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
    class Controls {
        class EEM_Background : RscText {
            idc = 10;
            colorBackground[] = {0.031, 0.035, 0.039, 1};
            x = 0.25; y = 0.16; w = 0.5; h = 0.56;
        };
        class EEM_Accent : RscText {
            idc = 100;
            colorBackground[] = {0.639, 0.749, 0.208, 1};
            x = 0.25; y = 0.16; w = 0.5; h = 0.003;
        };
        class EEM_Header : RscText {
            idc = 11;
            colorBackground[] = {0.063, 0.075, 0.082, 1};
            x = 0.25; y = 0.163; w = 0.5; h = 0.050;
        };
        class EEM_Logo : RscText {
            idc = 15;
            colorText[] = {0.639, 0.749, 0.208, 1};
            text = "EEM";
            style = 1;
            sizeEx = 0.03;
            x = 0.264; y = 0.172; w = 0.080; h = 0.032;
        };
        class EEM_Title : RscText {
            idc = 12;
            colorText[] = {0.949, 0.957, 0.961, 1};
            text = "Eden Editor Multiplayer";
            style = 1;
            sizeEx = 0.028;
            x = 0.358; y = 0.174; w = 0.240; h = 0.030;
        };
        class EEM_Led : RscText {
            idc = 13;
            colorBackground[] = {0.365, 0.4, 0.42, 1};
            x = 0.615; y = 0.18; w = 0.012; h = 0.020;
        };
        class EEM_Status : RscText {
            idc = 14;
            colorText[] = {0.545, 0.584, 0.608, 1};
            text = "OFFLINE";
            style = 1;
            align = "right";
            sizeEx = 0.022;
            x = 0.618; y = 0.176; w = 0.118; h = 0.026;
        };

        class EEM_TabJoin : RscButton {
            idc = 20;
            text = "JOIN";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.213; w = 0.1135; h = 0.036;
        };
        class EEM_TabHost : RscButton {
            idc = 21;
            text = "HOST";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.3835; y = 0.213; w = 0.1135; h = 0.036;
        };
        class EEM_TabAbout : RscButton {
            idc = 22;
            text = "ABOUT";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.503; y = 0.213; w = 0.1135; h = 0.036;
        };

        // ================= TAB 1 : JOIN ===================================
        class EEM_JoinTitle : RscText {
            idc = 30;
            text = "JOIN A SESSION";
            colorText[] = {0.761, 0.788, 0.804, 1};
            style = 1;
            sizeEx = 0.026;
            x = 0.264; y = 0.265; w = 0.472; h = 0.028;
        };
        class EEM_JoinHint : RscText {
            idc = 31;
            text = "Pick a public lobby, or enter the code a host gave you.";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.293; w = 0.472; h = 0.024;
        };
        class EEM_JoinList : RscListBox {
            idc = 32;
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorSelect[] = {0.031, 0.035, 0.039, 1};
            colorSelectBackground[] = {0.639, 0.749, 0.208, 1};
            colorBackground[] = {0.063, 0.075, 0.082, 1};
            rowHeight = 0.032;
            sizeEx = 0.026;
            x = 0.264; y = 0.321; w = 0.472; h = 0.150;
        };
        class EEM_JoinEmpty : RscText {
            idc = 33;
            text = "No public lobby right now.";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.375; w = 0.472; h = 0.026;
        };
        class EEM_CodeCaption : RscText {
            idc = 34;
            text = "CODE";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.479; w = 0.231; h = 0.024;
        };
        class EEM_Code : RscEdit {
            idc = 35;
            colorBackground[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorSelection[] = {0.031, 0.035, 0.039, 1};
            colorSelectionBackground[] = {0.639, 0.749, 0.208, 1};
            tooltip = "The code your host gave you.";
            text = "";
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.026;
            x = 0.264; y = 0.503; w = 0.231; h = 0.034;
        };
        class EEM_PassCaption : RscText {
            idc = 36;
            text = "PASSWORD";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.505; y = 0.479; w = 0.231; h = 0.024;
        };
        class EEM_Pass : RscEdit {
            idc = 37;
            colorBackground[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorSelection[] = {0.031, 0.035, 0.039, 1};
            colorSelectionBackground[] = {0.639, 0.749, 0.208, 1};
            tooltip = "Only for a locked lobby.";
            text = "";
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.026;
            x = 0.505; y = 0.503; w = 0.231; h = 0.034;
        };
        class EEM_JoinSelected : RscButton {
            idc = 79;
            text = "Join the selected lobby";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.543; w = 0.231; h = 0.036;
        };
        class EEM_JoinByCode : RscButton {
            idc = 38;
            text = "Join with the code";
            colorBackground[] = {0.427, 0.502, 0.137, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.505; y = 0.543; w = 0.231; h = 0.036;
        };

        // ================= TAB 2 : HOST ===================================
        class EEM_HostTitle : RscText {
            idc = 40;
            text = "HOST A SESSION";
            colorText[] = {0.761, 0.788, 0.804, 1};
            style = 1;
            sizeEx = 0.026;
            x = 0.264; y = 0.265; w = 0.472; h = 0.028;
        };
        class EEM_HostHint : RscText {
            idc = 41;
            text = "Public lobbies are listed for anyone on this server. Private ones need the code.";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.293; w = 0.472; h = 0.024;
        };
        class EEM_HostNameCaption : RscText {
            idc = 42;
            text = "NAME";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.327; w = 0.231; h = 0.024;
        };
        class EEM_HostName : RscEdit {
            idc = 43;
            colorBackground[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorSelection[] = {0.031, 0.035, 0.039, 1};
            colorSelectionBackground[] = {0.639, 0.749, 0.208, 1};
            tooltip = "Shown in the lobby list. Empty means your profile name.";
            text = "";
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.026;
            x = 0.264; y = 0.351; w = 0.231; h = 0.034;
        };
        class EEM_HostTopicCaption : RscText {
            idc = 44;
            text = "TOPIC";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.505; y = 0.327; w = 0.231; h = 0.024;
        };
        class EEM_HostTopic : RscEdit {
            idc = 45;
            colorBackground[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorSelection[] = {0.031, 0.035, 0.039, 1};
            colorSelectionBackground[] = {0.639, 0.749, 0.208, 1};
            tooltip = "One line on what you are building.";
            text = "";
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.026;
            x = 0.505; y = 0.351; w = 0.231; h = 0.034;
        };
        class EEM_VisCaption : RscText {
            idc = 46;
            text = "VISIBILITY";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.395; w = 0.231; h = 0.024;
        };
        class EEM_VisPublic : RscButton {
            idc = 47;
            text = "Public";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.419; w = 0.1105; h = 0.036;
        };
        class EEM_VisPrivate : RscButton {
            idc = 78;
            text = "Private";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.3845; y = 0.419; w = 0.1105; h = 0.036;
        };
        class EEM_MaxCaption : RscText {
            idc = 48;
            text = "MAX PLAYERS";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.505; y = 0.395; w = 0.231; h = 0.024;
        };
        class EEM_MaxPlayers : RscEdit {
            idc = 49;
            colorBackground[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorSelection[] = {0.031, 0.035, 0.039, 1};
            colorSelectionBackground[] = {0.639, 0.749, 0.208, 1};
            tooltip = "Between 1 and 64.";
            text = "8";
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.026;
            x = 0.505; y = 0.419; w = 0.1105; h = 0.034;
        };
        class EEM_HostPassCaption : RscText {
            idc = 60;
            text = "PASSWORD (OPTIONAL)";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.505; y = 0.461; w = 0.231; h = 0.024;
        };
        class EEM_HostPass : RscEdit {
            idc = 61;
            colorBackground[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorSelection[] = {0.031, 0.035, 0.039, 1};
            colorSelectionBackground[] = {0.639, 0.749, 0.208, 1};
            tooltip = "Hashed on the server, never sent back in clear.";
            text = "";
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.026;
            x = 0.505; y = 0.485; w = 0.231; h = 0.034;
        };
        class EEM_HostCreate : RscButton {
            idc = 62;
            text = "Create the session";
            colorBackground[] = {0.427, 0.502, 0.137, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.485; w = 0.231; h = 0.036;
        };
        class EEM_HostResult : RscText {
            idc = 63;
            text = "";
            colorText[] = {0.435, 0.749, 0.29, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.527; w = 0.472; h = 0.026;
        };

        // ================= TAB 3 : ABOUT ==================================
        class EEM_TabYou : RscButton {
            idc = 23;
            text = "YOU";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.6225; y = 0.213; w = 0.1135; h = 0.036;
        };
        class EEM_AboutTitle : RscText {
            idc = 50;
            text = "ABOUT EEM";
            colorText[] = {0.639, 0.749, 0.208, 1};
            style = 1;
            sizeEx = 0.026;
            x = 0.264; y = 0.265; w = 0.472; h = 0.028;
        };
        class EEM_AboutT100 : RscText {
            idc = 100;
            text = "Real-time collaborative Eden Editor for Arma 3.";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.3; w = 0.472; h = 0.026;
        };
        class EEM_AboutT101 : RscText {
            idc = 101;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.02;
            x = 0.264; y = 0.332; w = 0.472; h = 0.05;
        };
        class EEM_AboutT102 : RscText {
            idc = 102;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.02;
            x = 0.264; y = 0.47; w = 0.472; h = 0.044;
        };
        class EEM_AboutT103 : RscText {
            idc = 103;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.02;
            x = 0.264; y = 0.545; w = 0.472; h = 0.044;
        };
        class EEM_AboutL110 : RscText {
            idc = 110;
            text = "ADDON";
            colorText[] = {0.639, 0.749, 0.208, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.392; w = 0.100; h = 0.026;
        };
        class EEM_AboutL111 : RscText {
            idc = 111;
            text = "SERVER";
            colorText[] = {0.639, 0.749, 0.208, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.42; w = 0.100; h = 0.026;
        };
        class EEM_AboutL112 : RscText {
            idc = 112;
            text = "SESSION";
            colorText[] = {0.639, 0.749, 0.208, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.448; w = 0.100; h = 0.026;
        };
        class EEM_AboutL113 : RscText {
            idc = 113;
            text = "BRANCH";
            colorText[] = {0.639, 0.749, 0.208, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.476; w = 0.100; h = 0.026;
        };
        class EEM_AboutL114 : RscText {
            idc = 114;
            text = "STATE";
            colorText[] = {0.639, 0.749, 0.208, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.504; w = 0.100; h = 0.026;
        };
        class EEM_AboutV120 : RscText {
            idc = 120;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.372; y = 0.392; w = 0.364; h = 0.026;
        };
        class EEM_AboutV121 : RscText {
            idc = 121;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.372; y = 0.42; w = 0.364; h = 0.026;
        };
        class EEM_AboutV122 : RscText {
            idc = 122;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.372; y = 0.448; w = 0.364; h = 0.026;
        };
        class EEM_AboutV123 : RscText {
            idc = 123;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.372; y = 0.476; w = 0.364; h = 0.026;
        };
        class EEM_AboutV124 : RscText {
            idc = 124;
            text = "";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.372; y = 0.504; w = 0.364; h = 0.026;
        };

        class EEM_Docs : RscButton {
            idc = 52;
            text = "Open the documentation";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.501; w = 0.231; h = 0.036;
        };
        class EEM_CopyInfo : RscButton {
            idc = 53;
            text = "Copy info for a bug report";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.505; y = 0.501; w = 0.231; h = 0.036;
        };

        // ================= TAB 4 : YOU ===================================
        class EEM_YouTitle : RscText {
            idc = 80;
            text = "HOW OTHERS SEE YOU";
            colorText[] = {0.761, 0.788, 0.804, 1};
            style = 1;
            sizeEx = 0.026;
            x = 0.264; y = 0.265; w = 0.472; h = 0.028;
        };
        class EEM_YouHint : RscText {
            idc = 81;
            text = "Pick a marker colour. Everyone in the session sees your name and marker in it, so two people are never confused.";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.293; w = 0.472; h = 0.040;
        };
        class EEM_PseudoCaption : RscText {
            idc = 82;
            text = "DISPLAY NAME";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.345; w = 0.230; h = 0.024;
        };
        class EEM_Pseudo : RscEdit {
            idc = 83;
            colorBackground[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorSelection[] = {0.031, 0.035, 0.039, 1};
            colorSelectionBackground[] = {0.639, 0.749, 0.208, 1};
            tooltip = "What collaborators see. Empty means your Arma profile name.";
            text = "";
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.369; w = 0.230; h = 0.034;
        };
        class EEM_Apply : RscButton {
            idc = 84;
            text = "Apply";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.506; y = 0.369; w = 0.230; h = 0.034;
        };
        class EEM_SwatchCaption : RscText {
            idc = 85;
            text = "MARKER COLOUR";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.478; w = 0.230; h = 0.024;
        };
        class EEM_SwatchState : RscText {
            idc = 86;
            text = "";
            colorText[] = {0.639, 0.749, 0.208, 1};
            style = 1;
            align = "right";
            sizeEx = 0.020;
            x = 0.506; y = 0.478; w = 0.230; h = 0.024;
        };


        // ================= PICKER ======================================
        class EEM_PickCaption : RscText {
            idc = 88;
            text = "MARKER COLOUR";
            colorText[] = {0.761, 0.788, 0.804, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.264; y = 0.498; w = 0.300; h = 0.022;
        };
        class EEM_PickHex : RscText {
            idc = 89;
            text = "";
            colorText[] = {0.639, 0.749, 0.208, 1};
            style = 1;
            align = "right";
            font = "RobotoCondensed";
            sizeEx = 0.022;
            x = 0.380; y = 0.498; w = 0.356; h = 0.022;
        };
        class EEM_Cell0 : RscButton {
            idc = 400;
            text = "";
            colorBackground[] = {0.160, 0.060, 0.045, 1};
            colorFocused[] = {0.160, 0.060, 0.045, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.522; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell1 : RscButton {
            idc = 401;
            text = "";
            colorBackground[] = {0.320, 0.120, 0.090, 1};
            colorFocused[] = {0.320, 0.120, 0.090, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.316; y = 0.522; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell2 : RscButton {
            idc = 402;
            text = "";
            colorBackground[] = {0.480, 0.180, 0.134, 1};
            colorFocused[] = {0.480, 0.180, 0.134, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.368; y = 0.522; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell3 : RscButton {
            idc = 403;
            text = "";
            colorBackground[] = {0.640, 0.241, 0.179, 1};
            colorFocused[] = {0.640, 0.241, 0.179, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.42; y = 0.522; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell4 : RscButton {
            idc = 404;
            text = "";
            colorBackground[] = {0.800, 0.301, 0.224, 1};
            colorFocused[] = {0.800, 0.301, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.472; y = 0.522; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell5 : RscButton {
            idc = 405;
            text = "";
            colorBackground[] = {0.160, 0.147, 0.045, 1};
            colorFocused[] = {0.160, 0.147, 0.045, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.524; y = 0.522; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell6 : RscButton {
            idc = 406;
            text = "";
            colorBackground[] = {0.320, 0.293, 0.090, 1};
            colorFocused[] = {0.320, 0.293, 0.090, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.576; y = 0.522; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell7 : RscButton {
            idc = 407;
            text = "";
            colorBackground[] = {0.480, 0.440, 0.134, 1};
            colorFocused[] = {0.480, 0.440, 0.134, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.628; y = 0.522; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell8 : RscButton {
            idc = 408;
            text = "";
            colorBackground[] = {0.640, 0.586, 0.179, 1};
            colorFocused[] = {0.640, 0.586, 0.179, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.548; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell9 : RscButton {
            idc = 409;
            text = "";
            colorBackground[] = {0.800, 0.733, 0.224, 1};
            colorFocused[] = {0.800, 0.733, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.316; y = 0.548; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell10 : RscButton {
            idc = 410;
            text = "";
            colorBackground[] = {0.087, 0.160, 0.045, 1};
            colorFocused[] = {0.087, 0.160, 0.045, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.368; y = 0.548; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell11 : RscButton {
            idc = 411;
            text = "";
            colorBackground[] = {0.174, 0.320, 0.090, 1};
            colorFocused[] = {0.174, 0.320, 0.090, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.42; y = 0.548; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell12 : RscButton {
            idc = 412;
            text = "";
            colorBackground[] = {0.261, 0.480, 0.134, 1};
            colorFocused[] = {0.261, 0.480, 0.134, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.472; y = 0.548; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell13 : RscButton {
            idc = 413;
            text = "";
            colorBackground[] = {0.348, 0.640, 0.179, 1};
            colorFocused[] = {0.348, 0.640, 0.179, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.524; y = 0.548; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell14 : RscButton {
            idc = 414;
            text = "";
            colorBackground[] = {0.435, 0.800, 0.224, 1};
            colorFocused[] = {0.435, 0.800, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.576; y = 0.548; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell15 : RscButton {
            idc = 415;
            text = "";
            colorBackground[] = {0.045, 0.160, 0.089, 1};
            colorFocused[] = {0.045, 0.160, 0.089, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.628; y = 0.548; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell16 : RscButton {
            idc = 416;
            text = "";
            colorBackground[] = {0.090, 0.320, 0.178, 1};
            colorFocused[] = {0.090, 0.320, 0.178, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.574; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell17 : RscButton {
            idc = 417;
            text = "";
            colorBackground[] = {0.134, 0.480, 0.267, 1};
            colorFocused[] = {0.134, 0.480, 0.267, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.316; y = 0.574; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell18 : RscButton {
            idc = 418;
            text = "";
            colorBackground[] = {0.179, 0.640, 0.356, 1};
            colorFocused[] = {0.179, 0.640, 0.356, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.368; y = 0.574; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell19 : RscButton {
            idc = 419;
            text = "";
            colorBackground[] = {0.224, 0.800, 0.445, 1};
            colorFocused[] = {0.224, 0.800, 0.445, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.42; y = 0.574; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell20 : RscButton {
            idc = 420;
            text = "";
            colorBackground[] = {0.045, 0.145, 0.160, 1};
            colorFocused[] = {0.045, 0.145, 0.160, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.472; y = 0.574; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell21 : RscButton {
            idc = 421;
            text = "";
            colorBackground[] = {0.090, 0.289, 0.320, 1};
            colorFocused[] = {0.090, 0.289, 0.320, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.524; y = 0.574; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell22 : RscButton {
            idc = 422;
            text = "";
            colorBackground[] = {0.134, 0.434, 0.480, 1};
            colorFocused[] = {0.134, 0.434, 0.480, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.576; y = 0.574; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell23 : RscButton {
            idc = 423;
            text = "";
            colorBackground[] = {0.179, 0.579, 0.640, 1};
            colorFocused[] = {0.179, 0.579, 0.640, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.628; y = 0.574; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell24 : RscButton {
            idc = 424;
            text = "";
            colorBackground[] = {0.224, 0.723, 0.800, 1};
            colorFocused[] = {0.224, 0.723, 0.800, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.6; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell25 : RscButton {
            idc = 425;
            text = "";
            colorBackground[] = {0.045, 0.058, 0.160, 1};
            colorFocused[] = {0.045, 0.058, 0.160, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.316; y = 0.6; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell26 : RscButton {
            idc = 426;
            text = "";
            colorBackground[] = {0.090, 0.116, 0.320, 1};
            colorFocused[] = {0.090, 0.116, 0.320, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.368; y = 0.6; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell27 : RscButton {
            idc = 427;
            text = "";
            colorBackground[] = {0.134, 0.175, 0.480, 1};
            colorFocused[] = {0.134, 0.175, 0.480, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.42; y = 0.6; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell28 : RscButton {
            idc = 428;
            text = "";
            colorBackground[] = {0.179, 0.233, 0.640, 1};
            colorFocused[] = {0.179, 0.233, 0.640, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.472; y = 0.6; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell29 : RscButton {
            idc = 429;
            text = "";
            colorBackground[] = {0.224, 0.291, 0.800, 1};
            colorFocused[] = {0.224, 0.291, 0.800, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.524; y = 0.6; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell30 : RscButton {
            idc = 430;
            text = "";
            colorBackground[] = {0.118, 0.045, 0.160, 1};
            colorFocused[] = {0.118, 0.045, 0.160, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.576; y = 0.6; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell31 : RscButton {
            idc = 431;
            text = "";
            colorBackground[] = {0.236, 0.090, 0.320, 1};
            colorFocused[] = {0.236, 0.090, 0.320, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.628; y = 0.6; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell32 : RscButton {
            idc = 432;
            text = "";
            colorBackground[] = {0.353, 0.134, 0.480, 1};
            colorFocused[] = {0.353, 0.134, 0.480, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.626; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell33 : RscButton {
            idc = 433;
            text = "";
            colorBackground[] = {0.471, 0.179, 0.640, 1};
            colorFocused[] = {0.471, 0.179, 0.640, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.316; y = 0.626; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell34 : RscButton {
            idc = 434;
            text = "";
            colorBackground[] = {0.589, 0.224, 0.800, 1};
            colorFocused[] = {0.589, 0.224, 0.800, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.368; y = 0.626; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell35 : RscButton {
            idc = 435;
            text = "";
            colorBackground[] = {0.160, 0.045, 0.116, 1};
            colorFocused[] = {0.160, 0.045, 0.116, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.42; y = 0.626; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell36 : RscButton {
            idc = 436;
            text = "";
            colorBackground[] = {0.320, 0.090, 0.232, 1};
            colorFocused[] = {0.320, 0.090, 0.232, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.472; y = 0.626; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell37 : RscButton {
            idc = 437;
            text = "";
            colorBackground[] = {0.480, 0.134, 0.348, 1};
            colorFocused[] = {0.480, 0.134, 0.348, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.524; y = 0.626; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell38 : RscButton {
            idc = 438;
            text = "";
            colorBackground[] = {0.640, 0.179, 0.463, 1};
            colorFocused[] = {0.640, 0.179, 0.463, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.576; y = 0.626; w = 0.049999999999999996; h = 0.024;
        };
        class EEM_Cell39 : RscButton {
            idc = 439;
            text = "";
            colorBackground[] = {0.800, 0.224, 0.579, 1};
            colorFocused[] = {0.800, 0.224, 0.579, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.628; y = 0.626; w = 0.049999999999999996; h = 0.024;
        };

        // ---- footer ------------------------------------------------------
        class EEM_Footer : RscText {
            idc = 70;
            colorBackground[] = {0.063, 0.075, 0.082, 1};
            x = 0.25; y = 0.638; w = 0.5; h = 0.082;
        };
        class EEM_Collaborators : RscText {
            idc = 73;
            text = "alone in this session";
            colorText[] = {0.545, 0.584, 0.608, 1};
            style = 1;
            sizeEx = 0.022;
            x = 0.264; y = 0.644; w = 0.472; h = 0.024;
        };
        class EEM_Hint : RscText {
            idc = 71;
            text = "EEM: Tools > Eden Multiplayer";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.02;
            x = 0.264; y = 0.668; w = 0.3; h = 0.022;
        };
        class EEM_Version : RscText {
            idc = 72;
            text = "addon v0.2.0";
            colorText[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            sizeEx = 0.02;
            x = 0.596; y = 0.668; w = 0.14; h = 0.022;
        };
        class EEM_Close : RscButton {
            idc = 74;
            text = "Close";
            colorBackground[] = {0.427, 0.502, 0.137, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.264; y = 0.688; w = 0.1135; h = 0.036;
        };
        class EEM_Reconnect : RscButton {
            idc = 75;
            text = "Reconnect";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.3835; y = 0.688; w = 0.1135; h = 0.036;
        };
        class EEM_Refresh : RscButton {
            idc = 76;
            text = "Refresh";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.503; y = 0.688; w = 0.1135; h = 0.036;
        };
        class EEM_History : RscButton {
            idc = 77;
            text = "Undo / redo";
            colorBackground[] = {0.129, 0.153, 0.169, 1};
            colorFocused[] = {0.173, 0.204, 0.224, 1};
            colorPressed[] = {0.031, 0.035, 0.039, 1};
            colorText[] = {0.949, 0.957, 0.961, 1};
            colorDisabled[] = {0.365, 0.4, 0.42, 1};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.024;
            x = 0.6225; y = 0.688; w = 0.1135; h = 0.036;
        };
    };
};
