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
                    items[] = { "EEM_Status", "EEM_Connect", "EEM_Disconnect", "EEM_UndoMine", "EEM_RedoMine", "EEM_SnapSave", "EEM_SnapRestore", "EEM_Verify" };
                };
                class EEM_Status {
                    text = "EEM Sync status...";
                    opensNewWindow = 1;
                    action = "[] call EEM_fnc_menuStatus;";
                };
                class EEM_Connect {
                    text = "EEM Connect";
                    action = "[] call EEM_fnc_menuConnect;";
                };
                class EEM_Disconnect {
                    text = "EEM Disconnect";
                    action = "[] call EEM_fnc_menuDisconnect;";
                };
                class EEM_UndoMine {
                    text = "EEM Undo my last change";
                    action = "[] call EEM_fnc_undoMyLast;";
                };
                class EEM_RedoMine {
                    text = "EEM Redo";
                    action = "[] call EEM_fnc_redoMyLast;";
                };
                class EEM_SnapSave {
                    text = "EEM Save snapshot";
                    action = "[] call EEM_fnc_menuSaveSnapshot;";
                };
                class EEM_SnapRestore {
                    text = "EEM Restore latest snapshot";
                    action = "[] call EEM_fnc_menuRestore;";
                };
                class EEM_Verify {
                    text = "EEM Verify sync";
                    action = "[] call EEM_fnc_menuVerify;";
                };
                // Phase 12: git-like history (docs/BRANCHES.md). Branch
                // switch REBUILDS the mission, so it is announced in the
                // tooltip rather than being a silent destructive action.
                class EEM_BranchList {
                    text = "EEM Branches / current";
                    tooltip = "Show the branch list; toggles: first press queries, later presses print";
                    action = "[] call EEM_fnc_menuBranches;";
                };
                class EEM_BranchNew {
                    text = "EEM New branch";
                    tooltip = "Fork the current main head into a new branch";
                    action = "[] call EEM_fnc_menuBranchCreate;";
                };
                class EEM_BranchSwitch {
                    text = "EEM Switch branch (REBUILDS mission)";
                    action = "[] call EEM_fnc_menuBranchSwitch;";
                };
                class EEM_BranchMerge {
                    text = "EEM Merge branch into main";
                    // ENGINE-VERIFIED 2026-09-27: the config parser does NOT
                    // understand \" escapes -- it reads the backslash as a
                    // string terminator and the whole addon fails to load. Keep
                    // tooltips free of double quotes.
                    tooltip = "Host/admin. Needs a branch name; optional strategy: ours (default), theirs, fail";
                    action = "[] call EEM_fnc_menuBranchMerge;";
                };
            };
        };
    };
};

// Sync status dialog (opened from the menu above).
//
// Layout is one centred panel with a header bar, a label/value info grid, a
// collaborator list and a button row with a clear primary/secondary split.
// Control IDs are load-bearing: fn_menuOnLoad wires 40..44, fn_menuRefresh
// fills 12/20/30. Keep them in sync.
class RscText;
class RscButton;
class RscListBox;
class RscStructuredText;
class RscDisplayEEM {
    idd = 313831;
    movingEnable = 1;
    onLoad = "[] call EEM_fnc_menuOnLoad;";
    class Controls {
        // ---- shell -------------------------------------------------------
        class EEM_Background : RscText {
            idc = 10;
            colorBackground[] = {0.055, 0.063, 0.070, 0.96};
            x = 0.26; y = 0.12; w = 0.48; h = 0.76;
        };
        class EEM_Frame : RscText {
            idc = 100;
            colorBackground[] = {0.16, 0.18, 0.20, 1};
            x = 0.26; y = 0.12; w = 0.48; h = 0.004;
        };
        // ---- header ------------------------------------------------------
        class EEM_Header : RscText {
            idc = 11;
            colorBackground[] = {0.10, 0.11, 0.12, 1};
            x = 0.26; y = 0.124; w = 0.48; h = 0.05;
        };
        class EEM_HeaderEdge : RscText {
            idc = 101;
            colorBackground[] = {0.42, 0.48, 0.23, 1};
            x = 0.26; y = 0.174; w = 0.48; h = 0.0025;
        };
        class EEM_Title : RscText {
            idc = 12;
            text = "EDEN EDITOR MULTIPLAYER";
            colorText[] = {0.88, 0.90, 0.92, 1};
            style = 1;
            sizeEx = 0.030;
            x = 0.275; y = 0.130; w = 0.28; h = 0.038;
        };
        // Connection LED + label, recoloured from SQF (fn_menuRefresh).
        class EEM_Led : RscText {
            idc = 13;
            colorBackground[] = {0.42, 0.48, 0.23, 1};
            x = 0.655; y = 0.141; w = 0.012; h = 0.024;
        };
        class EEM_Status : RscText {
            idc = 14;
            text = "OFFLINE";
            colorText[] = {0.85, 0.45, 0.40, 1};
            style = 1;
            // right-aligned
            align = "right";
            sizeEx = 0.024;
            x = 0.55; y = 0.136; w = 0.18; h = 0.032;
        };
        // ---- info grid ---------------------------------------------------
        class EEM_InfoCaption : RscText {
            idc = 15;
            text = "SESSION";
            colorText[] = {0.42, 0.46, 0.50, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.278; y = 0.188; w = 0.20; h = 0.024;
        };
        class EEM_Info : RscStructuredText {
            idc = 20;
            sizeEx = 0.022;
            x = 0.278; y = 0.212; w = 0.445; h = 0.175;
        };
        // ---- collaborators ----------------------------------------------
        class EEM_UsersCaption : RscText {
            idc = 16;
            text = "COLLABORATORS";
            colorText[] = {0.42, 0.46, 0.50, 1};
            style = 1;
            sizeEx = 0.020;
            x = 0.278; y = 0.395; w = 0.20; h = 0.024;
        };
        class EEM_Users : RscListBox {
            idc = 30;
            colorText[] = {0.80, 0.83, 0.86, 1};
            colorSelect[] = {1, 1, 1, 1};
            colorSelectBackground[] = {0.22, 0.26, 0.14, 1};
            colorBackground[] = {0.07, 0.08, 0.09, 1};
            rowHeight = 0.032;
            sizeEx = 0.022;
            x = 0.278; y = 0.419; w = 0.445; h = 0.20;
        };
        class EEM_UsersEmpty : RscText {
            idc = 17;
            text = "no collaborators reported yet";
            colorText[] = {0.35, 0.38, 0.41, 1};
            style = 1;
            sizeEx = 0.021;
            x = 0.278; y = 0.470; w = 0.445; h = 0.03;
        };
        // ---- actions -----------------------------------------------------
        class EEM_BtnUndo : RscButton {
            idc = 43;
            text = "Undo mine";
            colorBackground[] = {0.14, 0.15, 0.17, 1};
            colorFocused[] = {0.22, 0.24, 0.27, 1};
            colorPressed[] = {0.10, 0.11, 0.12, 1};
            colorText[] = {0.80, 0.83, 0.86, 1};
            colorDisabled[] = {0.45, 0.47, 0.49, 0.5};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.022;
            x = 0.278; y = 0.635; w = 0.105; h = 0.038;
        };
        class EEM_BtnRedo : RscButton {
            idc = 44;
            text = "Redo";
            colorBackground[] = {0.14, 0.15, 0.17, 1};
            colorFocused[] = {0.22, 0.24, 0.27, 1};
            colorPressed[] = {0.10, 0.11, 0.12, 1};
            colorText[] = {0.80, 0.83, 0.86, 1};
            colorDisabled[] = {0.45, 0.47, 0.49, 0.5};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.022;
            x = 0.390; y = 0.635; w = 0.105; h = 0.038;
        };
        class EEM_BtnRefresh : RscButton {
            idc = 41;
            text = "Refresh";
            colorBackground[] = {0.14, 0.15, 0.17, 1};
            colorFocused[] = {0.22, 0.24, 0.27, 1};
            colorPressed[] = {0.10, 0.11, 0.12, 1};
            colorText[] = {0.80, 0.83, 0.86, 1};
            colorDisabled[] = {0.45, 0.47, 0.49, 0.5};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.022;
            x = 0.502; y = 0.635; w = 0.105; h = 0.038;
        };
        class EEM_BtnReconnect : RscButton {
            idc = 42;
            text = "Reconnect";
            colorBackground[] = {0.14, 0.15, 0.17, 1};
            colorFocused[] = {0.22, 0.24, 0.27, 1};
            colorPressed[] = {0.10, 0.11, 0.12, 1};
            colorText[] = {0.80, 0.83, 0.86, 1};
            colorDisabled[] = {0.45, 0.47, 0.49, 0.5};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.022;
            x = 0.614; y = 0.635; w = 0.109; h = 0.038;
        };
        // Primary action, visually distinct from the secondary row.
        class EEM_BtnClose : RscButton {
            idc = 40;
            text = "Close";
            colorBackground[] = {0.28, 0.32, 0.15, 1};
            colorFocused[] = {0.38, 0.44, 0.20, 1};
            colorPressed[] = {0.20, 0.23, 0.11, 1};
            colorText[] = {0.94, 0.96, 0.88, 1};
            colorDisabled[] = {0.45, 0.47, 0.49, 0.5};
            style = 1;
            font = "RobotoCondensed";
            sizeEx = 0.022;
            x = 0.278; y = 0.688; w = 0.445; h = 0.042;
        };
        // Footer hint.
        class EEM_Hint : RscText {
            idc = 18;
            text = "EEM menu: branches · snapshots · diff · revert · test";
            colorText[] = {0.36, 0.39, 0.42, 1};
            style = 1;
            sizeEx = 0.019;
            x = 0.278; y = 0.742; w = 0.445; h = 0.028;
        };
    };
};
