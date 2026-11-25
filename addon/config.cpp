class CfgPatches {
    class EEM {
        name = "Eden Editor Multiplayer";
        author = "FreeProject (FreeProject089)";
        // Must equal EEM_VERSION in server/src/protocol.ts: the server refuses a join whose
        // major version differs (docs/COMPAT.md).
        versionStr = "0.5.0";
        requiredVersion = 2.22;
        requiredAddons[] = {"3DEN"};
        // Missions saved with EEM loaded say so, and an Eden without it warns.
        is3DENmod = 1;
        units[] = {};
        weapons[] = {};
    };
};

class CfgMods {
    class EEM {
        dir = "@EEM";
        name = "Eden Editor Multiplayer (EEM) - Early Access";
        picture = "logo.paa";
        hidePicture = 0;
        hideName = 0;
        actionName = "GitHub";
        action = "https://github.com/FreeProject089/EdenEditorMultiplayer";
        description = "Edit the same Eden mission together, in real time. Early Access.";
        author = "FreeProject (FreeProject089)";
        tooltip = "Eden Editor Multiplayer - Early Access - by FreeProject";
        overview = "Edit the same Eden mission together, in real time. Early Access: features may still change. Created by FreeProject (FreeProject089). Free for personal, non-commercial use (see LICENSE). Arma 3 and Eden Editor are trademarks of Bohemia Interactive a.s.; EEM is not affiliated with Bohemia Interactive.";
    };
};

class CfgFunctions {
    class EEM {
        // Engine-managed globals, visible from every scope. A manual `call compile` of an
        // assignment file only defines scope-local globals, which breaks spawns and display EHs.
        class MissionFiles {
            // Sync of the saved mission folder; the extension does the disk work.
            file = "\eem\functions";
            class mfileBind {};
            class mfileOnJoin {};
            class mfileNote {};
            class mfileStatusText {};
            class mfileDockLine {};
            class mfileResolve {};
            class mfileToggle {};
        };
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
            class fixed3 {};
            class digestJson {};
            class djb2hex {};
            class stateDigest {};
        };
        class Capture {
            file = "\eem\functions";
            class captureOnHistory {};
            class captureNow {};
            class hookEvents {};
            class captureTick {};
            class captureDiff {};
            class makeCreateOp {};
            class makeUpdateOps {};
            class makeDeleteOp {};
            class makeConnOp {};
            class makeMissionOp {};
            class missionPoll {};
            class genArmSelected {};
            class applyWpType {};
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
            class groupLeader {};
            class groupLeaderSweep {};
            class createWaypoint {};
            class wpRouteIndex {};
            class wpOrder {};
            class wpEnsureRank {};
            class wpOrderOps {};
            class crewRead {};
            class crewApply {};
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
            class syncCheck {};
            class drawPresence {};
            class drawGhosts {};
            class liveMsg {};
            class liveSend {};
            class liveEnd {};
            class liveTick {};
            class liveItem {};
            class liveSweep {};
            class onLiveState {};
            class onPingState {};
            class pingInit {};
            class pingKey {};
            class pingMouse {};
            class pingPlace {};
            class pingSend {};
            class drawPings {};
            class drawMap {};
            class mapBuild {};
            class shortId {};
        };
        class Locks {
            file = "\eem\functions";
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
        // Generic attribute sync, code gate, resync (inventory, loadout, vehicle appearance,
        // init and condition code, layers, modded attributes). One contiguous block.
        class GenericSync {
            file = "\eem\functions";
            class isCodeKey {};
            class genValid {};
            class valEq {};
            class attrSpec {};
            class genRead {};
            class genWrite {};
            class genForCreate {};
            class genCapture {};
            class makeAttrOp {};
            class layerPath {};
            class layerApply {};
            class applySessionSettings {};
            class codeSyncSet {};
            class codeSweep {};
            class resyncRecv {};
            class resyncApply {};
            class resyncStep {};
            class attrAudit {};
            class atSync {};
            class atAction {};
        };
        // Live view of the other Eden users, missing content, terrain check and
        // the SQF entry points behind the in-game panel.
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
            class detachPlan {};
            class detachedEnter {};
            class worldStay {};
            class worldSwitch {};
            class edenStartPlan {};
            class edenStartLabel {};
            class edenStartToggle {};
            class edenStartApply {};
            class atDetach {};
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
            class menuArm {};
            class openWebUi {};
            class menuCopyInfo {};
            class colorHex {};
            // Called from the Eden debug console ("[] call EEM_fnc_menuBranchMerge"), not from the UI.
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
            class menuConnect {};
            class menuDisconnect {};
            class menuReconnect {};
            // Notification (BIS_fnc_3DENNotification, visible in Eden unlike
            // systemChat) and the hide/restore of the Eden icons and lines
            // behind the window.
            class menuSay {};
            class menuScene {};
        };
        // Bridge of the HTML panel (addon/ui/panel.html), shared with the dock's actions.
        class Panel {
            file = "\eem\functions";
            class panelRecv {};
            class panelCall {};
            class panelPush {};
            class panelWheel {};
            class panelResolve {};
            class panelTap {};
            class panelJoin {};
            class panelHost {};
            class panelInfo {};
            class panelAct {};
            class panelGoto {};
        };
        // Native Eden UI: the dock in display 313, the EEM menu, the toolbar buttons and the
        // dialogs. Layout: tools/gen_dock.cjs.
        class Dock {
            file = "\eem\functions";
            class dockInit {};
            class dockCtrl {};
            class dockAct {};
            class dockCmd {};
            class dockShow {};
            class dockTab {};
            class dockLayout {};
            class dockRefresh {};
            class dockLists {};
            class dockNote {};
            class dockPrompt {};
            class dockPromptLoad {};
            class dockPromptOk {};
            class dockAboutLoad {};
            class dockTap {};
            class dockMine {};
            class dockMerge {};
            class dockSel {};
            class dockPref {};
            class dockCall {};
            class dockQuery {};
            class dockGoto {};
        };
        // Saves and history export (auto-save setting, save to disk, export through the extension).
        class SavesExport {
            file = "\eem\functions";
            class autoSaveSet {};
            class autoSaveStart {};
            class autoSaveTick {};
            class saveDisk {};
            class exportHistory {};
            class exportOpen {};
            class reportProblem {};
            class reportCrashOffer {};
            class atSaves {};
            class atCoverage {};
            class atMfile {};
        };
        // fn_dockAct checks that these exist before calling them.
        class DockExternal {
            file = "\eem\functions";
            class openApp {};
            class localServer {};
            class resync {};
        };
        class Undo {
            file = "\eem\functions";
            class invertOp {};
        };
        // Branches and merges, Eden side (docs/BRANCHES.md).
        class Git {
            file = "\eem\functions";
            class sendCtrl {};
            class menuBranches {};
        };
        // Extension diagnosis, the main-menu screen and the launch intent (outside Eden).
        class Main {
            file = "\eem\functions";
            class extState {};
            class extProbe {};
            class mainButton {};
            class mainOpen {};
            class mainStart {};
            class mainStop {};
            class mainScreenLoad {};
            class mainScreenRefresh {};
            class mainAct {};
            class mainIntent {};
            class mainNote {};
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
        // An Eden preview (Play) and back (AGENTS.md §4.26).
        class Preview {
            file = "\eem\functions";
            class ehOnce {};
            class previewMirror {};
            class previewSave {};
            class previewExtState {};
            class previewFingerprint {};
            class previewRestore {};
            class previewResume {};
            class previewEnsure {};
            class previewTick {};
            class lastSession {};
            class lastSessionNote {};
            class rejoinLast {};
            class atPreview {};
            class atLaunch {};
            class atReview {};
            class atDigest {};
        };
        class Net {
            file = "\eem\functions";
            class opToJson {};
            class hashToJson {};
            class valToJson {};
            class numToJson {};
            class vecToJson {};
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
            class intentRequest {};
            class launchWatch {};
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
            // Also added by script in init3DEN; a config handler survives the mission namespace
            // a preview replaces. Both paths are idempotent.
            onMissionPreview = "['configStart'] call EEM_fnc_previewSave;";
            onMissionPreviewEnd = "['configEnd'] spawn EEM_fnc_previewEnsure;";
        };
    };
};

// Base classes of the generated UI below.
class ctrlMenuStrip;
class ctrlControlsGroupNoScrollbars;
class ctrlButtonToolbar;
// <<EEM-UI-BEGIN (generated by tools/gen_dock.cjs, do not edit by hand)
// Eden base classes the dock derives from (declared once; see config_lint).
class ctrlStatic;
class ctrlStaticBackground;
class ctrlStaticTitle;
class ctrlButton;
class ctrlEdit;
class ctrlListbox;

class display3DEN {
    class Controls {
        // Toolbar: the EEM logo (shows / hides the panel) and three one-click buttons.
        class Toolbar : ctrlControlsGroupNoScrollbars {
            class Controls {
                class EEM_ToolbarOpen : ctrlButtonToolbar {
                    idc = 313840;
                    action = "['toggle'] call EEM_fnc_dockAct;";
                    text = "\eem\data\tb_eem_ca.paa";
                    tooltip = "Show or hide the EEM panel (Ctrl+Shift+E)";
                    x = "170 * (pixelW * pixelGrid * 0.50)";
                    y = "1 * (pixelH * pixelGrid * 0.50)";
                    w = "5 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                };
                class EEM_ToolbarMine : ctrlButtonToolbar {
                    idc = 313841;
                    text = "\eem\data\tb_copy_ca.paa";
                    tooltip = "Work on my own copy (branch named after me)";
                    action = "['mine'] call EEM_fnc_dockAct;";
                    x = "175 * (pixelW * pixelGrid * 0.50)";
                    y = "1 * (pixelH * pixelGrid * 0.50)";
                    w = "5 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                };
                class EEM_ToolbarMerge : ctrlButtonToolbar {
                    idc = 313842;
                    text = "\eem\data\tb_merge_ca.paa";
                    tooltip = "Merge my copy back";
                    action = "['mergeMine'] call EEM_fnc_dockAct;";
                    x = "180 * (pixelW * pixelGrid * 0.50)";
                    y = "1 * (pixelH * pixelGrid * 0.50)";
                    w = "5 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                };
                class EEM_ToolbarApp : ctrlButtonToolbar {
                    idc = 313843;
                    text = "\eem\data\tb_app_ca.paa";
                    tooltip = "Open the EEM desktop app";
                    action = "['openApp'] call EEM_fnc_dockAct;";
                    x = "185 * (pixelW * pixelGrid * 0.50)";
                    y = "1 * (pixelH * pixelGrid * 0.50)";
                    w = "5 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                };
            };
        };
        class EEM_Dock : ctrlControlsGroupNoScrollbars {
            idc = 313850;
            x = "safezoneX + 6 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + 12.5 * (pixelH * pixelGrid * 0.50)";
            w = "60 * (pixelW * pixelGrid * 0.50)";
            h = "91 * (pixelH * pixelGrid * 0.50)";
            onLoad = "['dockLoad'] spawn EEM_fnc_previewEnsure;";
            class Controls {
                class EEM_Bg : ctrlStaticBackground {
                    idc = 313851;
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "0 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "91 * (pixelH * pixelGrid * 0.50)";
                    colorBackground[] = {0.098, 0.11, 0.078, 0.97};
                };
                class EEM_TitleBar : ctrlStaticTitle {
                    idc = 313852;
                    text = "";
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "0 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    moving = 0;
                    colorBackground[] = {0.071, 0.078, 0.059, 1};
                    colorText[] = {1, 0.69, 0, 1};
                };
                class EEM_TitleRule : ctrlStatic {
                    idc = -1;
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "4.7 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "0.3 * (pixelH * pixelGrid * 0.50)";
                    colorBackground[] = {1, 0.69, 0, 1};
                };
                class EEM_TitleIcon : ctrlStatic {
                    idc = 313969;
                    text = "\eem\data\tb_eem_ca.paa";
                    x = "1 * (pixelW * pixelGrid * 0.50)";
                    y = "0.5 * (pixelH * pixelGrid * 0.50)";
                    w = "4 * (pixelW * pixelGrid * 0.50)";
                    h = "4 * (pixelH * pixelGrid * 0.50)";
                    style = 48;
                };
                class EEM_TitleText : ctrlStatic {
                    idc = 313970;
                    text = "EEM";
                    x = "6 * (pixelW * pixelGrid * 0.50)";
                    y = "0 * (pixelH * pixelGrid * 0.50)";
                    w = "9 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    style = 0;
                    sizeEx = "3.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorText[] = {1, 0.973, 0.933, 1};
                };
                class EEM_Led : ctrlStatic {
                    idc = 313853;
                    x = "15 * (pixelW * pixelGrid * 0.50)";
                    y = "1.5 * (pixelH * pixelGrid * 0.50)";
                    w = "2 * (pixelW * pixelGrid * 0.50)";
                    h = "2 * (pixelH * pixelGrid * 0.50)";
                    colorBackground[] = {0.4, 0.4, 0.4, 1};
                };
                class EEM_StatusWord : ctrlStatic {
                    idc = 313854;
                    text = "OFFLINE";
                    x = "18 * (pixelW * pixelGrid * 0.50)";
                    y = "0 * (pixelH * pixelGrid * 0.50)";
                    w = "19 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    style = 0;
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorText[] = {1, 0.973, 0.933, 1};
                };
                class EEM_PeopleCount : ctrlStatic {
                    idc = 313855;
                    text = "";
                    x = "37 * (pixelW * pixelGrid * 0.50)";
                    y = "0 * (pixelH * pixelGrid * 0.50)";
                    w = "12 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    style = 1;
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorText[] = {0.902, 0.886, 0.827, 1};
                };
                class EEM_Collapse : ctrlButton {
                    idc = 313856;
                    text = "-";
                    tooltip = "Fold or unfold the panel";
                    action = "['collapse'] call EEM_fnc_dockAct;";
                    x = "49.5 * (pixelW * pixelGrid * 0.50)";
                    y = "0 * (pixelH * pixelGrid * 0.50)";
                    w = "5 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0.071, 0.078, 0.059, 0};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.071, 0.078, 0.059, 0};
                    colorText[] = {0.902, 0.886, 0.827, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_Close : ctrlButton {
                    idc = 313857;
                    text = "x";
                    tooltip = "Hide the panel (Ctrl+Shift+E shows it again)";
                    action = "['hide'] call EEM_fnc_dockAct;";
                    x = "55 * (pixelW * pixelGrid * 0.50)";
                    y = "0 * (pixelH * pixelGrid * 0.50)";
                    w = "5 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0.071, 0.078, 0.059, 0};
                    colorBackgroundActive[] = {0.784, 0.271, 0.184, 1};
                    colorBackgroundFocused[] = {0.784, 0.271, 0.184, 1};
                    colorFocused[] = {0.784, 0.271, 0.184, 1};
                    colorBackgroundDisabled[] = {0.071, 0.078, 0.059, 0};
                    colorText[] = {0.902, 0.886, 0.827, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_Banner : ctrlStatic {
                    idc = 313964;
                    text = "Not synced: different map";
                    show = 0;
                    x = "1 * (pixelW * pixelGrid * 0.50)";
                    y = "5.5 * (pixelH * pixelGrid * 0.50)";
                    w = "44 * (pixelW * pixelGrid * 0.50)";
                    h = "4 * (pixelH * pixelGrid * 0.50)";
                    style = 2;
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0.55, 0.32, 0.05, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                };
                class EEM_BannerSwitch : ctrlButton {
                    idc = 313965;
                    text = "Switch";
                    tooltip = "Switch to the terrain of the session";
                    action = "['worldSwitch'] call EEM_fnc_dockAct;";
                    show = 0;
                    x = "46.5 * (pixelW * pixelGrid * 0.50)";
                    y = "5.5 * (pixelH * pixelGrid * 0.50)";
                    w = "12.5 * (pixelW * pixelGrid * 0.50)";
                    h = "4 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {1, 0.69, 0, 1};
                    colorBackgroundActive[] = {1, 0.776, 0.251, 1};
                    colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
                    colorFocused[] = {1, 0.776, 0.251, 1};
                    colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
                    colorText[] = {0.106, 0.114, 0.09, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_QMine : ctrlButton {
                    idc = 313860;
                    text = "Copy";
                    tooltip = "Work on my own copy: a branch named after you, switched to in one click";
                    action = "['mine'] call EEM_fnc_dockAct;";
                    x = "1 * (pixelW * pixelGrid * 0.50)";
                    y = "10 * (pixelH * pixelGrid * 0.50)";
                    w = "11 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0.165, 0.18, 0.133, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_QMerge : ctrlButton {
                    idc = 313861;
                    text = "Merge";
                    tooltip = "Merge my copy back into the branch I came from (main), with a conflict summary";
                    action = "['mergeMine'] call EEM_fnc_dockAct;";
                    x = "12.6 * (pixelW * pixelGrid * 0.50)";
                    y = "10 * (pixelH * pixelGrid * 0.50)";
                    w = "11 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0.165, 0.18, 0.133, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_QUndo : ctrlButton {
                    idc = 313862;
                    text = "Undo";
                    tooltip = "Undo my last change (everybody sees it)";
                    action = "['undo'] call EEM_fnc_dockAct;";
                    x = "24.2 * (pixelW * pixelGrid * 0.50)";
                    y = "10 * (pixelH * pixelGrid * 0.50)";
                    w = "11 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0.165, 0.18, 0.133, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_QRedo : ctrlButton {
                    idc = 313863;
                    text = "Redo";
                    tooltip = "Redo the change I just undid";
                    action = "['redo'] call EEM_fnc_dockAct;";
                    x = "35.8 * (pixelW * pixelGrid * 0.50)";
                    y = "10 * (pixelH * pixelGrid * 0.50)";
                    w = "11 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0.165, 0.18, 0.133, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_QSave : ctrlButton {
                    idc = 313864;
                    text = "Save";
                    tooltip = "Save a version of the mission now, for the whole session (Ctrl+Shift+B). Name it from the Saves page";
                    action = "['saveNow'] call EEM_fnc_dockAct;";
                    x = "47.4 * (pixelW * pixelGrid * 0.50)";
                    y = "10 * (pixelH * pixelGrid * 0.50)";
                    w = "11 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {1, 0.69, 0, 1};
                    colorBackgroundActive[] = {1, 0.776, 0.251, 1};
                    colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
                    colorFocused[] = {1, 0.776, 0.251, 1};
                    colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
                    colorText[] = {0.106, 0.114, 0.09, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_Tab0 : ctrlButton {
                    idc = 313865;
                    text = "Join";
                    tooltip = "Session: connect, host, join";
                    action = "['tab0'] call EEM_fnc_dockAct;";
                    x = "1 * (pixelW * pixelGrid * 0.50)";
                    y = "15.5 * (pixelH * pixelGrid * 0.50)";
                    w = "11.4 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0, 0, 0, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_Tab1 : ctrlButton {
                    idc = 313866;
                    text = "People";
                    tooltip = "Who is here";
                    action = "['tab1'] call EEM_fnc_dockAct;";
                    x = "12.6 * (pixelW * pixelGrid * 0.50)";
                    y = "15.5 * (pixelH * pixelGrid * 0.50)";
                    w = "11.4 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0, 0, 0, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_Tab2 : ctrlButton {
                    idc = 313867;
                    text = "Copies";
                    tooltip = "Branches: work on a copy, merge it back";
                    action = "['tab2'] call EEM_fnc_dockAct;";
                    x = "24.2 * (pixelW * pixelGrid * 0.50)";
                    y = "15.5 * (pixelH * pixelGrid * 0.50)";
                    w = "11.4 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0, 0, 0, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_Tab3 : ctrlButton {
                    idc = 313868;
                    text = "Saves";
                    tooltip = "Saved versions";
                    action = "['tab3'] call EEM_fnc_dockAct;";
                    x = "35.8 * (pixelW * pixelGrid * 0.50)";
                    y = "15.5 * (pixelH * pixelGrid * 0.50)";
                    w = "11.4 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0, 0, 0, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_Tab4 : ctrlButton {
                    idc = 313869;
                    text = "Setup";
                    tooltip = "Settings";
                    action = "['tab4'] call EEM_fnc_dockAct;";
                    x = "47.4 * (pixelW * pixelGrid * 0.50)";
                    y = "15.5 * (pixelH * pixelGrid * 0.50)";
                    w = "11.4 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0, 0, 0, 1};
                    colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                    colorFocused[] = {0.239, 0.271, 0.204, 1};
                    colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_T0 : ctrlControlsGroupNoScrollbars {
                    idc = 313870;
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "21 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "56 * (pixelH * pixelGrid * 0.50)";
                    class Controls {
                        class EEM_Hr0 : ctrlStatic {
                            idc = -1;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "29.5 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "0.25 * (pixelH * pixelGrid * 0.50)";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                        };
                        class EEM_SessInfo : ctrlStatic {
                            idc = 313880;
                            text = "";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "0 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "11 * (pixelH * pixelGrid * 0.50)";
                            style = "0x10 + 0x200";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorText[] = {0.902, 0.886, 0.827, 1};
                        };
                        class EEM_SessConnect : ctrlButton {
                            idc = 313881;
                            text = "Connect";
                            tooltip = "Connect to the EEM server (listen mode)";
                            action = "['connect'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "12 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessDisconnect : ctrlButton {
                            idc = 313882;
                            text = "Disconnect";
                            tooltip = "Leave the server. Local objects stay; remote changes stop";
                            action = "['disconnect'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "12 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessHost : ctrlButton {
                            idc = 313883;
                            text = "Host session";
                            tooltip = "Create a session from this mission and get an invite code";
                            action = "['host'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "18 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {1, 0.69, 0, 1};
                            colorBackgroundActive[] = {1, 0.776, 0.251, 1};
                            colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
                            colorFocused[] = {1, 0.776, 0.251, 1};
                            colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
                            colorText[] = {0.106, 0.114, 0.09, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessJoinCode : ctrlButton {
                            idc = 313884;
                            text = "Join by code";
                            tooltip = "Join a session with the code its host gave you";
                            action = "['joinCode'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "18 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessList : ctrlButton {
                            idc = 313885;
                            text = "Refresh list";
                            tooltip = "Ask the server for the public sessions";
                            action = "['sessions'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "24 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessInvite : ctrlButton {
                            idc = 313886;
                            text = "Copy invite";
                            tooltip = "Copy the join code of the session you host to the clipboard";
                            action = "['copyInvite'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "24 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessLb : ctrlListbox {
                            idc = 313887;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "30 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "14 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.071, 0.078, 0.059, 0.9};
                            colorText[] = {0.902, 0.886, 0.827, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                            colorSelect[] = {0.106, 0.114, 0.09, 1};
                            colorSelect2[] = {0.106, 0.114, 0.09, 1};
                            colorSelectBackground[] = {0.71, 0.49, 0, 0.85};
                            colorSelectBackground2[] = {0.71, 0.49, 0, 0.85};
                        };
                        class EEM_SessJoinSel : ctrlButton {
                            idc = 313888;
                            text = "Join selected";
                            tooltip = "Join the session highlighted in the list";
                            action = "['joinSel'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "45 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessLeave : ctrlButton {
                            idc = 313889;
                            text = "Leave session";
                            tooltip = "Leave the current session (a local backup is kept)";
                            action = "['leave'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "45 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.29, 0.118, 0.09, 1};
                            colorBackgroundActive[] = {0.784, 0.271, 0.184, 1};
                            colorBackgroundFocused[] = {0.784, 0.271, 0.184, 1};
                            colorFocused[] = {0.784, 0.271, 0.184, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessSwitch : ctrlButton {
                            idc = 313966;
                            text = "Switch map";
                            tooltip = "Close Eden and reopen it on the terrain of the session";
                            action = "['worldSwitch'] call EEM_fnc_dockAct;";
                            show = 0;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "51 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {1, 0.69, 0, 1};
                            colorBackgroundActive[] = {1, 0.776, 0.251, 1};
                            colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
                            colorFocused[] = {1, 0.776, 0.251, 1};
                            colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
                            colorText[] = {0.106, 0.114, 0.09, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessStay : ctrlButton {
                            idc = 313967;
                            text = "Stay here";
                            tooltip = "Stay here, work locally: you see the session (people, presence) but nothing is sent or applied";
                            action = "['worldStay'] call EEM_fnc_dockAct;";
                            show = 0;
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "51 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SessFiles : ctrlStatic {
                            idc = 313978;
                            text = "";
                            show = 0;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "51 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            style = "0x10 + 0x200";
                            sizeEx = "2.4 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorText[] = {0.902, 0.886, 0.827, 1};
                        };
                    };
                };
                class EEM_T1 : ctrlControlsGroupNoScrollbars {
                    idc = 313871;
                    show = 0;
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "21 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "56 * (pixelH * pixelGrid * 0.50)";
                    class Controls {
                        class EEM_PeopleLb : ctrlListbox {
                            idc = 313890;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "0 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "44 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.071, 0.078, 0.059, 0.9};
                            colorText[] = {0.902, 0.886, 0.827, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                            colorSelect[] = {0.106, 0.114, 0.09, 1};
                            colorSelect2[] = {0.106, 0.114, 0.09, 1};
                            colorSelectBackground[] = {0.71, 0.49, 0, 0.85};
                            colorSelectBackground2[] = {0.71, 0.49, 0, 0.85};
                        };
                        class EEM_PeopleSum : ctrlStatic {
                            idc = 313892;
                            text = "";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "45 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorText[] = {0.902, 0.886, 0.827, 1};
                        };
                        class EEM_PeopleGoto : ctrlButton {
                            idc = 313891;
                            text = "Go to person";
                            tooltip = "Move the Eden camera to where the highlighted person is looking";
                            action = "['gotoSel'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "50.5 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_PeoplePing : ctrlButton {
                            idc = 313975;
                            text = "Ping here";
                            tooltip = "Place a temporary ping in your colour at the middle of the view (Alt+Q or Shift+middle click: at the cursor). Everybody on your copy sees it for 8 s";
                            action = "['pingHere'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "50.5 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                    };
                };
                class EEM_T2 : ctrlControlsGroupNoScrollbars {
                    idc = 313872;
                    show = 0;
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "21 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "56 * (pixelH * pixelGrid * 0.50)";
                    class Controls {
                        class EEM_Hr1 : ctrlStatic {
                            idc = -1;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "17.9 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "0.25 * (pixelH * pixelGrid * 0.50)";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                        };
                        class EEM_BrCur : ctrlStatic {
                            idc = 313893;
                            text = "";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "0 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorText[] = {0.902, 0.886, 0.827, 1};
                        };
                        class EEM_BrMine : ctrlButton {
                            idc = 313894;
                            text = "WORK ON MY OWN COPY";
                            tooltip = "Create a branch named after you and switch to it. Nothing you do there touches main until you merge";
                            action = "['mine'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "5.5 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5.5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {1, 0.69, 0, 1};
                            colorBackgroundActive[] = {1, 0.776, 0.251, 1};
                            colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
                            colorFocused[] = {1, 0.776, 0.251, 1};
                            colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
                            colorText[] = {0.106, 0.114, 0.09, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_BrMerge : ctrlButton {
                            idc = 313895;
                            text = "MERGE MY COPY BACK";
                            tooltip = "Merge this branch into the one you came from. Conflicts are listed, nothing is overwritten silently";
                            action = "['mergeMine'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "12 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5.5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {1, 0.69, 0, 1};
                            colorBackgroundActive[] = {1, 0.776, 0.251, 1};
                            colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
                            colorFocused[] = {1, 0.776, 0.251, 1};
                            colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
                            colorText[] = {0.106, 0.114, 0.09, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_BrKeepMain : ctrlButton {
                            idc = 313896;
                            text = "Keep target";
                            tooltip = "After a conflict: the target branch wins every conflicting object";
                            action = "['resolveMain'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "18.5 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_BrKeepMine : ctrlButton {
                            idc = 313897;
                            text = "Keep my copy";
                            tooltip = "After a conflict: my copy wins every conflicting object";
                            action = "['resolveMine'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "18.5 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_BrLb : ctrlListbox {
                            idc = 313898;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "24.5 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "14 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.071, 0.078, 0.059, 0.9};
                            colorText[] = {0.902, 0.886, 0.827, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                            colorSelect[] = {0.106, 0.114, 0.09, 1};
                            colorSelect2[] = {0.106, 0.114, 0.09, 1};
                            colorSelectBackground[] = {0.71, 0.49, 0, 0.85};
                            colorSelectBackground2[] = {0.71, 0.49, 0, 0.85};
                        };
                        class EEM_BrSwitch : ctrlButton {
                            idc = 313899;
                            text = "Switch";
                            tooltip = "Rebuild the mission from the highlighted copy";
                            action = "['branchSwitch'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "39 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_BrNew : ctrlButton {
                            idc = 313900;
                            text = "New...";
                            tooltip = "Fork a new copy from main under a name you type";
                            action = "['branchNew'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "39 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_BrMergeInto : ctrlButton {
                            idc = 313901;
                            text = "Merge into...";
                            tooltip = "Merge the highlighted copy into another one you name";
                            action = "['branchMergeInto'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "45 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_BrDelete : ctrlButton {
                            idc = 313902;
                            text = "Delete";
                            tooltip = "Delete the highlighted copy (not main)";
                            action = "['branchDelete'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "45 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.29, 0.118, 0.09, 1};
                            colorBackgroundActive[] = {0.784, 0.271, 0.184, 1};
                            colorBackgroundFocused[] = {0.784, 0.271, 0.184, 1};
                            colorFocused[] = {0.784, 0.271, 0.184, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_BrResult : ctrlStatic {
                            idc = 313903;
                            text = "";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "50.5 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5.5 * (pixelH * pixelGrid * 0.50)";
                            style = "0x10 + 0x200";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorText[] = {1, 0.973, 0.933, 1};
                        };
                    };
                };
                class EEM_T3 : ctrlControlsGroupNoScrollbars {
                    idc = 313873;
                    show = 0;
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "21 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "56 * (pixelH * pixelGrid * 0.50)";
                    class Controls {
                        class EEM_Hr2 : ctrlStatic {
                            idc = -1;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "24.4 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "0.25 * (pixelH * pixelGrid * 0.50)";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                        };
                        class EEM_Hr3 : ctrlStatic {
                            idc = -1;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "36.4 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "0.25 * (pixelH * pixelGrid * 0.50)";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                        };
                        class EEM_SaveLb : ctrlListbox {
                            idc = 313904;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "0 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "24 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.071, 0.078, 0.059, 0.9};
                            colorText[] = {0.902, 0.886, 0.827, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                            colorSelect[] = {0.106, 0.114, 0.09, 1};
                            colorSelect2[] = {0.106, 0.114, 0.09, 1};
                            colorSelectBackground[] = {0.71, 0.49, 0, 0.85};
                            colorSelectBackground2[] = {0.71, 0.49, 0, 0.85};
                        };
                        class EEM_SaveNew : ctrlButton {
                            idc = 313905;
                            text = "Save now";
                            tooltip = "Save a version of the mission now (Ctrl+Shift+B)";
                            action = "['saveNow'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "25 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {1, 0.69, 0, 1};
                            colorBackgroundActive[] = {1, 0.776, 0.251, 1};
                            colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
                            colorFocused[] = {1, 0.776, 0.251, 1};
                            colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
                            colorText[] = {0.106, 0.114, 0.09, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SaveNamed : ctrlButton {
                            idc = 313910;
                            text = "Save as...";
                            tooltip = "Save a version and give it a name";
                            action = "['saveVersion'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "25 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SaveRestore : ctrlButton {
                            idc = 313906;
                            text = "Restore";
                            tooltip = "Replace this mission with the highlighted version (asks first)";
                            action = "['restoreSel'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "31 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SavePreview : ctrlButton {
                            idc = 313907;
                            text = "Preview";
                            tooltip = "Show what Restore would change, without changing anything";
                            action = "['previewSel'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "31 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SaveAuto : ctrlButton {
                            idc = 313908;
                            text = "";
                            tooltip = "Auto-save a version every N minutes while you host (off, 5, 10, 30). Click to change";
                            action = "['autoCycle'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "37 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SaveRefresh : ctrlButton {
                            idc = 313909;
                            text = "Refresh";
                            tooltip = "Ask the server for the list of versions";
                            action = "['versionsRefresh'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "37 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SaveDisk : ctrlButton {
                            idc = 313911;
                            text = "Save to disk";
                            tooltip = "Eden Save As with the name EEM_<session>_r<version> on the clipboard: a real mission folder with an .sqm";
                            action = "['saveDisk'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "43 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SaveBackup : ctrlButton {
                            idc = 313971;
                            text = "Backup";
                            tooltip = "Keep a local copy of the session in your profile (last 5 are kept)";
                            action = "['backup'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "43 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SaveExport : ctrlButton {
                            idc = 313972;
                            text = "Export";
                            tooltip = "Export the history (copies, versions, who changed what) to a file (Ctrl+Shift+X)";
                            action = "['exportHistory'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "49 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SaveFolder : ctrlButton {
                            idc = 313973;
                            text = "Open folder";
                            tooltip = "Open the folder the exports are saved in";
                            action = "['exportOpen'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "49 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                    };
                };
                class EEM_T4 : ctrlControlsGroupNoScrollbars {
                    idc = 313874;
                    show = 0;
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "21 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "56 * (pixelH * pixelGrid * 0.50)";
                    class Controls {
                        class EEM_Hr4 : ctrlStatic {
                            idc = -1;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "23.4 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "0.25 * (pixelH * pixelGrid * 0.50)";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                        };
                        class EEM_Hr5 : ctrlStatic {
                            idc = -1;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "29.4 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "0.25 * (pixelH * pixelGrid * 0.50)";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                        };
                        class EEM_Hr6 : ctrlStatic {
                            idc = -1;
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "47.4 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "0.25 * (pixelH * pixelGrid * 0.50)";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                        };
                        class EEM_SetPeers : ctrlButton {
                            idc = 313912;
                            text = "";
                            tooltip = "Draw the other users (name, camera, selection) in the 3D view";
                            action = "['prefPeers'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "0 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetActive : ctrlButton {
                            idc = 313913;
                            text = "";
                            tooltip = "ON: others are drawn only while they edit or move. OFF (default): always visible";
                            action = "['prefActive'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "6 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetToasts : ctrlButton {
                            idc = 313914;
                            text = "";
                            tooltip = "Notifications such as: Alice moved 3 objects";
                            action = "['prefToasts'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "12 * (pixelH * pixelGrid * 0.50)";
                            w = "58 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetMapMem : ctrlButton {
                            idc = 313976;
                            text = "";
                            tooltip = "Draw the other members (arrow, name, selection) on the Eden 2D map";
                            action = "['prefMapMembers'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "18 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetPingSnd : ctrlButton {
                            idc = 313977;
                            text = "";
                            tooltip = "Play a soft sound when someone pings";
                            action = "['prefPingSound'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "18 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetName : ctrlButton {
                            idc = 313916;
                            text = "My name...";
                            tooltip = "The name other people see";
                            action = "['setName'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "24 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetServer : ctrlButton {
                            idc = 313917;
                            text = "Server...";
                            tooltip = "Address of the EEM server";
                            action = "['setServer'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "24 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetConsole : ctrlButton {
                            idc = 313918;
                            text = "Web console";
                            tooltip = "Open the EEM web console in a browser";
                            action = "['console'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "30 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetCopy : ctrlButton {
                            idc = 313919;
                            text = "Sync check";
                            tooltip = "Who you see, the last presence received per member, the last operation sent and received. Printed to the log and put on the clipboard";
                            action = "['syncCheck'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "30 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetApp : ctrlButton {
                            idc = 313920;
                            text = "Open EEM app";
                            tooltip = "Open the EEM desktop app (launcher)";
                            action = "['openApp'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "36 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetLocal : ctrlButton {
                            idc = 313921;
                            text = "Local server";
                            tooltip = "Start or stop the local EEM server";
                            action = "['localServer'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "36 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetAbout : ctrlButton {
                            idc = 313922;
                            text = "About";
                            tooltip = "Version and credits";
                            action = "['about'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "42 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetReport : ctrlButton {
                            idc = 313974;
                            text = "Report problem";
                            tooltip = "Collect the Arma and EEM logs into one zip (secrets masked) and show it in Explorer. Send that zip when something breaks";
                            action = "['reportProblem'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "42 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetSide : ctrlButton {
                            idc = 313915;
                            text = "";
                            tooltip = "Dock the panel on the left or on the right of the 3D view";
                            action = "['dockSide'] call EEM_fnc_dockAct;";
                            x = "1 * (pixelW * pixelGrid * 0.50)";
                            y = "48 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                        class EEM_SetEdenStart : ctrlButton {
                            idc = 313968;
                            text = "";
                            tooltip = "When the game starts, open the Eden editor by itself (also switchable on the main menu). Takes effect once per game start";
                            action = "['prefEdenStart'] call EEM_fnc_dockAct;";
                            x = "31.5 * (pixelW * pixelGrid * 0.50)";
                            y = "48 * (pixelH * pixelGrid * 0.50)";
                            w = "28.5 * (pixelW * pixelGrid * 0.50)";
                            h = "5 * (pixelH * pixelGrid * 0.50)";
                            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                            colorBackground[] = {0.165, 0.18, 0.133, 1};
                            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
                            colorFocused[] = {0.239, 0.271, 0.204, 1};
                            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
                            colorText[] = {1, 0.973, 0.933, 1};
                            colorDisabled[] = {0.561, 0.549, 0.486, 1};
                        };
                    };
                };
                class EEM_Hr7 : ctrlStatic {
                    idc = -1;
                    x = "0 * (pixelW * pixelGrid * 0.50)";
                    y = "20.65 * (pixelH * pixelGrid * 0.50)";
                    w = "60 * (pixelW * pixelGrid * 0.50)";
                    h = "0.3 * (pixelH * pixelGrid * 0.50)";
                    colorBackground[] = {0.165, 0.18, 0.133, 1};
                };
                class EEM_Hr8 : ctrlStatic {
                    idc = -1;
                    x = "1 * (pixelW * pixelGrid * 0.50)";
                    y = "77.4 * (pixelH * pixelGrid * 0.50)";
                    w = "58 * (pixelW * pixelGrid * 0.50)";
                    h = "0.25 * (pixelH * pixelGrid * 0.50)";
                    colorBackground[] = {0.165, 0.18, 0.133, 1};
                };
                class EEM_Hr9 : ctrlStatic {
                    idc = -1;
                    x = "1 * (pixelW * pixelGrid * 0.50)";
                    y = "83.4 * (pixelH * pixelGrid * 0.50)";
                    w = "58 * (pixelW * pixelGrid * 0.50)";
                    h = "0.25 * (pixelH * pixelGrid * 0.50)";
                    colorBackground[] = {0.165, 0.18, 0.133, 1};
                };
                class EEM_CmdEdit : ctrlEdit {
                    idc = 313930;
                    tooltip = "Command line. Type help, or: connect, host, join <code>, who, mine, merge, branch new <name>, save, undo ...";
                    x = "1 * (pixelW * pixelGrid * 0.50)";
                    y = "78 * (pixelH * pixelGrid * 0.50)";
                    w = "49 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {0.071, 0.078, 0.059, 0.95};
                    colorText[] = {1, 0.973, 0.933, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                    colorSelection[] = {0.71, 0.49, 0, 1};
                };
                class EEM_CmdRun : ctrlButton {
                    idc = 313931;
                    text = "Run";
                    tooltip = "Run the command";
                    action = "['run'] call EEM_fnc_dockAct;";
                    x = "51 * (pixelW * pixelGrid * 0.50)";
                    y = "78 * (pixelH * pixelGrid * 0.50)";
                    w = "8 * (pixelW * pixelGrid * 0.50)";
                    h = "5 * (pixelH * pixelGrid * 0.50)";
                    sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorBackground[] = {1, 0.69, 0, 1};
                    colorBackgroundActive[] = {1, 0.776, 0.251, 1};
                    colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
                    colorFocused[] = {1, 0.776, 0.251, 1};
                    colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
                    colorText[] = {0.106, 0.114, 0.09, 1};
                    colorDisabled[] = {0.561, 0.549, 0.486, 1};
                };
                class EEM_Footer : ctrlStatic {
                    idc = 313932;
                    text = "";
                    x = "1 * (pixelW * pixelGrid * 0.50)";
                    y = "84 * (pixelH * pixelGrid * 0.50)";
                    w = "58 * (pixelW * pixelGrid * 0.50)";
                    h = "6.5 * (pixelH * pixelGrid * 0.50)";
                    style = "0x10 + 0x200";
                    sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
                    colorText[] = {0.659, 0.643, 0.576, 1};
                };
            };
        };
        class MenuStrip : ctrlMenuStrip {
            class Items {
                items[] += { "EEM_Top" };
                class EEM_Top {
                    text = "EEM";
                    tooltip = "Eden Multiplayer";
                    items[] = { "EEM_MSession", "EEM_MPeople", "EEM_MBranch", "EEM_MSaves", "EEM_MFiles", "EEM_MExport", "EEM_MEdit", "EEM_MView", "EEM_MHelp" };
                };
                class EEM_MSession {
                    text = "Session";
                    tooltip = "Connect, host, join, invite";
                    items[] = { "EEM_MConnect", "EEM_MRejoin", "EEM_MDisconnect", "Separator", "EEM_MHost", "EEM_MJoinCode", "EEM_MSessions", "EEM_MInvite", "Separator", "EEM_MLeave", "EEM_MLocal" };
                };
                class EEM_MConnect {
                    text = "Connect";
                    tooltip = "Connect to the EEM server (rejoins the session this game was in, if any)";
                    action = "['connect'] call EEM_fnc_dockAct;";
                };
                class EEM_MRejoin {
                    text = "Rejoin last session";
                    tooltip = "Join again the session you were in, on the same server. No password when this game still holds its resume token";
                    action = "['rejoin'] call EEM_fnc_dockAct;";
                };
                class EEM_MDisconnect {
                    text = "Disconnect";
                    tooltip = "Leave the server; local objects are kept";
                    action = "['disconnect'] call EEM_fnc_dockAct;";
                };
                class EEM_MHost {
                    text = "Host session...";
                    tooltip = "Create a session from this mission and get an invite code";
                    action = "['host'] call EEM_fnc_dockAct;";
                };
                class EEM_MJoinCode {
                    text = "Join by code...";
                    tooltip = "Join a session with the code its host gave you";
                    action = "['joinCode'] call EEM_fnc_dockAct;";
                };
                class EEM_MSessions {
                    text = "Sessions list";
                    tooltip = "Show the public sessions";
                    action = "['tab0Sessions'] call EEM_fnc_dockAct;";
                };
                class EEM_MInvite {
                    text = "Copy invite code";
                    tooltip = "Copy the join code of the session you host";
                    action = "['copyInvite'] call EEM_fnc_dockAct;";
                };
                class EEM_MLeave {
                    text = "Leave session";
                    tooltip = "Leave the current session";
                    action = "['leave'] call EEM_fnc_dockAct;";
                };
                class EEM_MLocal {
                    text = "Host on this PC (start / stop server)";
                    tooltip = "Start or stop the local EEM server";
                    action = "['localServer'] call EEM_fnc_dockAct;";
                };
                class EEM_MPeople {
                    text = "People";
                    tooltip = "Who is here";
                    items[] = { "EEM_MWho", "EEM_MGoto", "EEM_MPing", "Separator", "EEM_MPeers", "EEM_MActive", "EEM_MMapMem", "EEM_MPingSnd" };
                };
                class EEM_MWho {
                    text = "Who is here";
                    tooltip = "List the people in the session with their colours and copies";
                    action = "['tab1'] call EEM_fnc_dockAct;";
                };
                class EEM_MGoto {
                    text = "Go to selected person";
                    tooltip = "Move the camera to the person highlighted in the People page";
                    action = "['gotoSel'] call EEM_fnc_dockAct;";
                };
                class EEM_MPing {
                    text = "Ping here";
                    tooltip = "Place a temporary ping in your colour at the middle of the view (Alt+Q: at the cursor)";
                    action = "['pingHere'] call EEM_fnc_dockAct;";
                };
                class EEM_MPeers {
                    text = "Show / hide other users";
                    tooltip = "Toggle drawing the others in the 3D view";
                    action = "['prefPeers'] call EEM_fnc_dockAct;";
                };
                class EEM_MActive {
                    text = "Show others only while they edit";
                    tooltip = "Toggle: others fade when idle";
                    action = "['prefActive'] call EEM_fnc_dockAct;";
                };
                class EEM_MMapMem {
                    text = "Show members on map";
                    tooltip = "Toggle drawing the others on the Eden 2D map";
                    action = "['prefMapMembers'] call EEM_fnc_dockAct;";
                };
                class EEM_MPingSnd {
                    text = "Ping sound on / off";
                    tooltip = "Toggle the soft sound when someone pings";
                    action = "['prefPingSound'] call EEM_fnc_dockAct;";
                };
                class EEM_MBranch {
                    text = "Copies";
                    tooltip = "Work on a copy (branch), merge it back";
                    items[] = { "EEM_MMine", "EEM_MMergeMine", "Separator", "EEM_MBrList", "EEM_MBrNew", "EEM_MBrSwitch", "EEM_MBrMerge", "EEM_MBrDelete" };
                };
                class EEM_MMine {
                    text = "Work on my own copy";
                    tooltip = "Create a copy named after you and switch to it (Ctrl+Shift+C)";
                    action = "['mine'] call EEM_fnc_dockAct;";
                    shortcuts[] = { 1582 };
                    picture = "\eem\data\tb_copy_ca.paa";
                };
                class EEM_MMergeMine {
                    text = "Merge my copy back";
                    tooltip = "Merge into the copy you came from (Ctrl+Shift+M)";
                    action = "['mergeMine'] call EEM_fnc_dockAct;";
                    shortcuts[] = { 1586 };
                    picture = "\eem\data\tb_merge_ca.paa";
                };
                class EEM_MBrList {
                    text = "Copies list";
                    tooltip = "Open the Copies page";
                    action = "['tab2'] call EEM_fnc_dockAct;";
                };
                class EEM_MBrNew {
                    text = "New copy...";
                    tooltip = "Fork a named copy from main";
                    action = "['branchNew'] call EEM_fnc_dockAct;";
                };
                class EEM_MBrSwitch {
                    text = "Switch to selected copy";
                    tooltip = "Rebuild the mission from the copy highlighted in the Copies page";
                    action = "['branchSwitch'] call EEM_fnc_dockAct;";
                };
                class EEM_MBrMerge {
                    text = "Merge selected copy into...";
                    tooltip = "Merge the highlighted copy into another";
                    action = "['branchMergeInto'] call EEM_fnc_dockAct;";
                };
                class EEM_MBrDelete {
                    text = "Delete selected copy";
                    tooltip = "Delete the highlighted copy (not main)";
                    action = "['branchDelete'] call EEM_fnc_dockAct;";
                };
                class EEM_MSaves {
                    text = "Saves";
                    tooltip = "Versions, auto-save, save to disk";
                    items[] = { "EEM_MSaveNow", "EEM_MSaveVer", "EEM_MHistory", "EEM_MRestore", "EEM_MPreview", "Separator", "EEM_MAuto", "Separator", "EEM_MDisk", "EEM_MBackup" };
                };
                class EEM_MSaveNow {
                    text = "Save a version now";
                    tooltip = "Save a version of the mission on the server (Ctrl+Shift+B)";
                    action = "['saveNow'] call EEM_fnc_dockAct;";
                    shortcuts[] = { 1584 };
                    picture = "\a3\3DEN\Data\Displays\Display3DEN\ToolBar\save_ca.paa";
                };
                class EEM_MSaveVer {
                    text = "Save a version with a name...";
                    tooltip = "Save a version and give it a name";
                    action = "['saveVersion'] call EEM_fnc_dockAct;";
                };
                class EEM_MHistory {
                    text = "Versions list";
                    tooltip = "Open the Saves page: version, author and time (Ctrl+Shift+H)";
                    action = "['tab3'] call EEM_fnc_dockAct;";
                    shortcuts[] = { 1571 };
                };
                class EEM_MRestore {
                    text = "Restore selected version";
                    tooltip = "Replace this mission with the highlighted version";
                    action = "['restoreSel'] call EEM_fnc_dockAct;";
                };
                class EEM_MPreview {
                    text = "Preview selected version";
                    tooltip = "Show what restoring the highlighted version would change";
                    action = "['previewSel'] call EEM_fnc_dockAct;";
                };
                class EEM_MAuto {
                    text = "Auto-save";
                    tooltip = "Save a version by itself every N minutes while you host";
                    items[] = { "EEM_MAutoOff", "EEM_MAuto5", "EEM_MAuto10", "EEM_MAuto30" };
                };
                class EEM_MAutoOff {
                    text = "Off";
                    tooltip = "No automatic versions";
                    action = "['autoOff'] call EEM_fnc_dockAct;";
                };
                class EEM_MAuto5 {
                    text = "Every 5 minutes";
                    tooltip = "A version every 5 minutes if something changed";
                    action = "['auto5'] call EEM_fnc_dockAct;";
                };
                class EEM_MAuto10 {
                    text = "Every 10 minutes";
                    tooltip = "A version every 10 minutes if something changed";
                    action = "['auto10'] call EEM_fnc_dockAct;";
                };
                class EEM_MAuto30 {
                    text = "Every 30 minutes";
                    tooltip = "A version every 30 minutes if something changed";
                    action = "['auto30'] call EEM_fnc_dockAct;";
                };
                class EEM_MDisk {
                    text = "Save mission to disk...";
                    tooltip = "Eden Save As with the name EEM_<session>_r<version> on the clipboard";
                    action = "['saveDisk'] call EEM_fnc_dockAct;";
                    picture = "\a3\3DEN\Data\Displays\Display3DEN\ToolBar\saveas_ca.paa";
                };
                class EEM_MBackup {
                    text = "Local backup now";
                    tooltip = "Keep a local copy in your profile";
                    action = "['backup'] call EEM_fnc_dockAct;";
                };
                class EEM_MFiles {
                    text = "Mission files";
                    tooltip = "Scripts, images and sounds of the saved mission folder, synced (never mission.sqm)";
                    items[] = { "EEM_MFStatus", "EEM_MFToggle", "Separator", "EEM_MFOurs", "EEM_MFTheirs", "EEM_MFBoth" };
                };
                class EEM_MFStatus {
                    text = "Mission files status";
                    tooltip = "Say what the mission file sync is doing (synced, waiting for a save, conflicts)";
                    action = "['mfStatus'] call EEM_fnc_dockAct;";
                };
                class EEM_MFToggle {
                    text = "Sync mission files on / off";
                    tooltip = "Your setting: off = nothing of your mission folder is sent or written";
                    action = "['mfToggle'] call EEM_fnc_dockAct;";
                };
                class EEM_MFOurs {
                    text = "Conflict: keep the first version";
                    tooltip = "For the first conflicted file: keep the version the session had first (git --ours)";
                    action = "['mfOurs'] call EEM_fnc_dockAct;";
                };
                class EEM_MFTheirs {
                    text = "Conflict: keep the second version";
                    tooltip = "For the first conflicted file: keep the version that arrived second (git --theirs)";
                    action = "['mfTheirs'] call EEM_fnc_dockAct;";
                };
                class EEM_MFBoth {
                    text = "Conflict: keep both";
                    tooltip = "Text: both edits one after the other. Image or sound: both files kept";
                    action = "['mfBoth'] call EEM_fnc_dockAct;";
                };
                class EEM_MExport {
                    text = "Export";
                    tooltip = "History as a file";
                    items[] = { "EEM_MExportHist", "EEM_MExportOpen" };
                };
                class EEM_MExportHist {
                    text = "Export history...";
                    tooltip = "Save copies, versions and who changed what to a file (Ctrl+Shift+X)";
                    action = "['exportHistory'] call EEM_fnc_dockAct;";
                    shortcuts[] = { 1581 };
                };
                class EEM_MExportOpen {
                    text = "Open exports folder";
                    tooltip = "Open the folder the exports are saved in";
                    action = "['exportOpen'] call EEM_fnc_dockAct;";
                    picture = "\a3\3DEN\Data\Displays\Display3DEN\ToolBar\open_ca.paa";
                };
                class EEM_MEdit {
                    text = "Edit";
                    tooltip = "Undo, redo, resync";
                    items[] = { "EEM_MUndo", "EEM_MRedo", "Separator", "EEM_MResync", "EEM_MVerify" };
                };
                class EEM_MUndo {
                    text = "Undo my last change";
                    tooltip = "Submit the inverse of your last change";
                    action = "['undo'] call EEM_fnc_dockAct;";
                    picture = "\a3\3DEN\Data\Displays\Display3DEN\ToolBar\undo_ca.paa";
                };
                class EEM_MRedo {
                    text = "Redo my last change";
                    tooltip = "Re-submit a change you undid";
                    action = "['redo'] call EEM_fnc_dockAct;";
                    picture = "\a3\3DEN\Data\Displays\Display3DEN\ToolBar\redo_ca.paa";
                };
                class EEM_MResync {
                    text = "Resync from server";
                    tooltip = "Repair what differs from the server";
                    action = "['resync'] call EEM_fnc_dockAct;";
                };
                class EEM_MVerify {
                    text = "Verify sync";
                    tooltip = "Compare digests with the server";
                    action = "['verify'] call EEM_fnc_dockAct;";
                };
                class EEM_MView {
                    text = "View";
                    tooltip = "Panel and settings";
                    items[] = { "EEM_MToggle", "EEM_MCmd", "Separator", "EEM_MSetPage", "EEM_MToasts", "EEM_MName", "EEM_MServer" };
                };
                class EEM_MToggle {
                    text = "Show / hide EEM panel";
                    tooltip = "Show or hide the compact EEM panel (Ctrl+Shift+E)";
                    action = "['toggle'] call EEM_fnc_dockAct;";
                    shortcuts[] = { 1554 };
                    picture = "\eem\data\tb_eem_ca.paa";
                };
                class EEM_MCmd {
                    text = "Command line";
                    tooltip = "Put the cursor in the command line of the panel";
                    action = "['cmdFocus'] call EEM_fnc_dockAct;";
                };
                class EEM_MSetPage {
                    text = "Settings page";
                    tooltip = "Open the Setup page";
                    action = "['tab4'] call EEM_fnc_dockAct;";
                };
                class EEM_MToasts {
                    text = "Notifications on / off";
                    tooltip = "Toggle the ""Alice moved 3 objects"" notifications";
                    action = "['prefToasts'] call EEM_fnc_dockAct;";
                };
                class EEM_MName {
                    text = "My name...";
                    tooltip = "Change the name others see";
                    action = "['setName'] call EEM_fnc_dockAct;";
                };
                class EEM_MServer {
                    text = "Server...";
                    tooltip = "Change the server address";
                    action = "['setServer'] call EEM_fnc_dockAct;";
                };
                class EEM_MHelp {
                    text = "Help";
                    tooltip = "App, console, about";
                    items[] = { "EEM_MApp", "EEM_MAdmin", "EEM_MConsole", "EEM_MInfo", "EEM_MReport", "EEM_MReportD", "Separator", "EEM_MAbout" };
                };
                class EEM_MApp {
                    text = "Open EEM app";
                    tooltip = "Open the EEM desktop app";
                    action = "['openApp'] call EEM_fnc_dockAct;";
                    picture = "\eem\data\tb_app_ca.paa";
                };
                class EEM_MAdmin {
                    text = "Admin console";
                    tooltip = "Open the EEM desktop app to administer the server";
                    action = "['adminConsole'] call EEM_fnc_dockAct;";
                };
                class EEM_MConsole {
                    text = "Web console";
                    tooltip = "Open the web console in a browser";
                    action = "['console'] call EEM_fnc_dockAct;";
                };
                class EEM_MInfo {
                    text = "Copy diagnostics";
                    tooltip = "Put the version line on the clipboard";
                    action = "['copyInfo'] call EEM_fnc_dockAct;";
                };
                class EEM_MReport {
                    text = "Report a problem...";
                    tooltip = "Collect the Arma and EEM logs into one zip (secrets masked) and show it in Explorer";
                    action = "['reportProblem'] call EEM_fnc_dockAct;";
                };
                class EEM_MReportD {
                    text = "Report a problem with crash dumps...";
                    tooltip = "Same, and add the crash dumps of the last 24 hours (large, they cannot be masked)";
                    action = "['reportProblemDumps'] call EEM_fnc_dockAct;";
                };
                class EEM_MAbout {
                    text = "About / Credits";
                    tooltip = "Version and credits";
                    action = "['about'] call EEM_fnc_dockAct;";
                };
            };
        };
    };
};

class RscDisplayEEMInput {
    idd = 313832;
    movingEnable = 0;
    onLoad = "[_this select 0] call EEM_fnc_dockPromptLoad;";
    class Controls {
        class EEM_PDim : ctrlStatic {
            idc = 313940;
            x = "safezoneXAbs";
            y = "safezoneY";
            w = "safezoneWAbs";
            h = "safezoneH";
            colorBackground[] = {0, 0, 0, 0.45};
        };
        class EEM_PBox : ctrlStaticBackground {
            idc = 313941;
            x = "safezoneX + safezoneW / 2 - 40 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 15 * (pixelH * pixelGrid * 0.50) + 0 * (pixelH * pixelGrid * 0.50)";
            w = "80 * (pixelW * pixelGrid * 0.50)";
            h = "30 * (pixelH * pixelGrid * 0.50)";
            colorBackground[] = {0.098, 0.11, 0.078, 0.98};
        };
        class EEM_PTitle : ctrlStaticTitle {
            idc = 313942;
            x = "safezoneX + safezoneW / 2 - 40 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 15 * (pixelH * pixelGrid * 0.50) + 0 * (pixelH * pixelGrid * 0.50)";
            w = "80 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "EEM";
            colorBackground[] = {0.071, 0.078, 0.059, 1};
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_PRule : ctrlStatic {
            idc = -1;
            x = "safezoneX + safezoneW / 2 - 40 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 15 * (pixelH * pixelGrid * 0.50) + 4.7 * (pixelH * pixelGrid * 0.50)";
            w = "80 * (pixelW * pixelGrid * 0.50)";
            h = "0.3 * (pixelH * pixelGrid * 0.50)";
            colorBackground[] = {1, 0.69, 0, 1};
        };
        class EEM_PHint : ctrlStatic {
            idc = 313943;
            x = "safezoneX + safezoneW / 2 - 40 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 15 * (pixelH * pixelGrid * 0.50) + 6 * (pixelH * pixelGrid * 0.50)";
            w = "76 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_PEdit : ctrlEdit {
            idc = 313944;
            x = "safezoneX + safezoneW / 2 - 40 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 15 * (pixelH * pixelGrid * 0.50) + 12 * (pixelH * pixelGrid * 0.50)";
            w = "76 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "";
            onKeyDown = "if ((_this select 1) == 28) then { [] call EEM_fnc_dockPromptOk; }; false";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.071, 0.078, 0.059, 0.95};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
            colorSelection[] = {0.71, 0.49, 0, 1};
        };
        class EEM_POk : ctrlButton {
            idc = 313945;
            x = "safezoneX + safezoneW / 2 - 40 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 15 * (pixelH * pixelGrid * 0.50) + 21 * (pixelH * pixelGrid * 0.50)";
            w = "36 * (pixelW * pixelGrid * 0.50)";
            h = "6 * (pixelH * pixelGrid * 0.50)";
            text = "OK";
            action = "[] call EEM_fnc_dockPromptOk;";
            tooltip = "Confirm";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {1, 0.69, 0, 1};
            colorBackgroundActive[] = {1, 0.776, 0.251, 1};
            colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
            colorFocused[] = {1, 0.776, 0.251, 1};
            colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
            colorText[] = {0.106, 0.114, 0.09, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_PCancel : ctrlButton {
            idc = 313946;
            x = "safezoneX + safezoneW / 2 - 40 * (pixelW * pixelGrid * 0.50) + 42 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 15 * (pixelH * pixelGrid * 0.50) + 21 * (pixelH * pixelGrid * 0.50)";
            w = "36 * (pixelW * pixelGrid * 0.50)";
            h = "6 * (pixelH * pixelGrid * 0.50)";
            text = "Cancel";
            action = "closeDialog 2;";
            tooltip = "Close without doing anything";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
    };
};
class RscDisplayEEMAbout {
    idd = 313833;
    movingEnable = 0;
    onLoad = "[_this select 0] call EEM_fnc_dockAboutLoad;";
    class Controls {
        class EEM_ADim : ctrlStatic {
            idc = 313950;
            x = "safezoneXAbs";
            y = "safezoneY";
            w = "safezoneWAbs";
            h = "safezoneH";
            colorBackground[] = {0, 0, 0, 0.45};
        };
        class EEM_ABox : ctrlStaticBackground {
            idc = 313951;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 0 * (pixelH * pixelGrid * 0.50)";
            w = "90 * (pixelW * pixelGrid * 0.50)";
            h = "96 * (pixelH * pixelGrid * 0.50)";
            colorBackground[] = {0.098, 0.11, 0.078, 0.98};
        };
        class EEM_ATitle : ctrlStaticTitle {
            idc = 313952;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 0 * (pixelH * pixelGrid * 0.50)";
            w = "90 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "About EEM";
            colorBackground[] = {0.071, 0.078, 0.059, 1};
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_ARule : ctrlStatic {
            idc = -1;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 4.7 * (pixelH * pixelGrid * 0.50)";
            w = "90 * (pixelW * pixelGrid * 0.50)";
            h = "0.3 * (pixelH * pixelGrid * 0.50)";
            colorBackground[] = {1, 0.69, 0, 1};
        };
        class EEM_ALine0 : ctrlStatic {
            idc = 313953;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 7 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Eden Editor Multiplayer";
            sizeEx = "3.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {1, 0.973, 0.933, 1};
        };
        class EEM_ALine1 : ctrlStatic {
            idc = 313954;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 12 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_ALine2 : ctrlStatic {
            idc = 313955;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 17 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Created by FreeProject (FreeProject089)";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_ALine3 : ctrlStatic {
            idc = 313956;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 22 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Early Access: features may still change.";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.659, 0.643, 0.576, 1};
        };
        class EEM_ALine4 : ctrlStatic {
            idc = 313957;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 27 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "COMPONENTS";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_ALine5 : ctrlStatic {
            idc = 313958;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 32 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Arma addon: Eden menu, dock, presence";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_ALine6 : ctrlStatic {
            idc = 313959;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 37 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Server: Node.js, authoritative";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_ALine7 : ctrlStatic {
            idc = 313960;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 42 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Extension: native WebSocket bridge";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_ALine9 : ctrlStatic {
            idc = 313979;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 47 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Launcher: desktop app, runs the server";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_ALine10 : ctrlStatic {
            idc = 313980;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 52 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "LICENCE AND THIRD PARTIES";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_ALine11 : ctrlStatic {
            idc = 313981;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 57 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Free for personal, non-commercial use.";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_ALine12 : ctrlStatic {
            idc = 313982;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 62 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Full terms: the LICENSE file of the project.";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.659, 0.643, 0.576, 1};
        };
        class EEM_ALine13 : ctrlStatic {
            idc = 313983;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 67 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Arma 3 and Eden Editor are trademarks of";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_ALine14 : ctrlStatic {
            idc = 313984;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 72 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Bohemia Interactive a.s. (not affiliated).";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.902, 0.886, 0.827, 1};
        };
        class EEM_ALine15 : ctrlStatic {
            idc = 313985;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 77 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Optional cloudflared keeps its own licence.";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.659, 0.643, 0.576, 1};
        };
        class EEM_ALine8 : ctrlStatic {
            idc = 313961;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 82 * (pixelH * pixelGrid * 0.50)";
            w = "84 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "github.com/FreeProject089/EdenEditorMultiplayer";
            sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_ACopy : ctrlButton {
            idc = 313962;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 3 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 88 * (pixelH * pixelGrid * 0.50)";
            w = "40 * (pixelW * pixelGrid * 0.50)";
            h = "6 * (pixelH * pixelGrid * 0.50)";
            text = "Copy GitHub link";
            action = "copyToClipboard 'https://github.com/FreeProject089/EdenEditorMultiplayer';";
            tooltip = "Copy the project address to the clipboard";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_AClose : ctrlButton {
            idc = 313963;
            x = "safezoneX + safezoneW / 2 - 45 * (pixelW * pixelGrid * 0.50) + 47 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 48 * (pixelH * pixelGrid * 0.50) + 88 * (pixelH * pixelGrid * 0.50)";
            w = "40 * (pixelW * pixelGrid * 0.50)";
            h = "6 * (pixelH * pixelGrid * 0.50)";
            text = "Close";
            action = "closeDialog 2;";
            tooltip = "Close";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
    };
};
class RscDisplayEEMMain {
    idd = 313834;
    movingEnable = 0;
    onLoad = "[_this select 0] call EEM_fnc_mainScreenLoad;";
    onUnload = "[] call EEM_fnc_mainStop;";
    class Controls {
        class EEM_MMDim : ctrlStatic {
            idc = 313986;
            x = "safezoneXAbs";
            y = "safezoneY";
            w = "safezoneWAbs";
            h = "safezoneH";
            colorBackground[] = {0, 0, 0, 0.45};
        };
        class EEM_MMBox : ctrlStaticBackground {
            idc = 313987;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 0 * (pixelH * pixelGrid * 0.50)";
            w = "104 * (pixelW * pixelGrid * 0.50)";
            h = "88 * (pixelH * pixelGrid * 0.50)";
            colorBackground[] = {0.098, 0.11, 0.078, 0.98};
        };
        class EEM_MMTitle : ctrlStaticTitle {
            idc = 313988;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 0 * (pixelH * pixelGrid * 0.50)";
            w = "104 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "EEM - Eden Editor Multiplayer";
            colorBackground[] = {0.071, 0.078, 0.059, 1};
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_MMRule : ctrlStatic {
            idc = -1;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 0 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 4.7 * (pixelH * pixelGrid * 0.50)";
            w = "104 * (pixelW * pixelGrid * 0.50)";
            h = "0.3 * (pixelH * pixelGrid * 0.50)";
            colorBackground[] = {1, 0.69, 0, 1};
        };
        class EEM_MMStatus : ctrlStatic {
            idc = 313990;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 6 * (pixelH * pixelGrid * 0.50)";
            w = "100 * (pixelW * pixelGrid * 0.50)";
            h = "8 * (pixelH * pixelGrid * 0.50)";
            text = "";
            style = "0x10 + 0x200";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {1, 0.973, 0.933, 1};
        };
        class EEM_MMSessHead : ctrlStatic {
            idc = 313994;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 15 * (pixelH * pixelGrid * 0.50)";
            w = "62 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Sessions on the server";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_MMWorldHead : ctrlStatic {
            idc = 313995;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 66 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 15 * (pixelH * pixelGrid * 0.50)";
            w = "36 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Terrain";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {1, 0.69, 0, 1};
        };
        class EEM_MMSessLb : ctrlListbox {
            idc = 313991;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 20 * (pixelH * pixelGrid * 0.50)";
            w = "62 * (pixelW * pixelGrid * 0.50)";
            h = "36 * (pixelH * pixelGrid * 0.50)";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.071, 0.078, 0.059, 0.9};
            colorText[] = {0.902, 0.886, 0.827, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
            colorSelect[] = {0.106, 0.114, 0.09, 1};
            colorSelect2[] = {0.106, 0.114, 0.09, 1};
            colorSelectBackground[] = {0.71, 0.49, 0, 0.85};
            colorSelectBackground2[] = {0.71, 0.49, 0, 0.85};
        };
        class EEM_MMWorldLb : ctrlListbox {
            idc = 313992;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 66 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 20 * (pixelH * pixelGrid * 0.50)";
            w = "36 * (pixelW * pixelGrid * 0.50)";
            h = "36 * (pixelH * pixelGrid * 0.50)";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.071, 0.078, 0.059, 0.9};
            colorText[] = {0.902, 0.886, 0.827, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
            colorSelect[] = {0.106, 0.114, 0.09, 1};
            colorSelect2[] = {0.106, 0.114, 0.09, 1};
            colorSelectBackground[] = {0.71, 0.49, 0, 0.85};
            colorSelectBackground2[] = {0.71, 0.49, 0, 0.85};
        };
        class EEM_MMJoin : ctrlButton {
            idc = 313996;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 58 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Join selected";
            action = "['mmJoin'] call EEM_fnc_dockAct;";
            tooltip = "Open Eden on the terrain of the highlighted session and join it";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {1, 0.69, 0, 1};
            colorBackgroundActive[] = {1, 0.776, 0.251, 1};
            colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
            colorFocused[] = {1, 0.776, 0.251, 1};
            colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
            colorText[] = {0.106, 0.114, 0.09, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMJoinCode : ctrlButton {
            idc = 313997;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 36 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 58 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Join by code...";
            action = "['mmJoinCode'] call EEM_fnc_dockAct;";
            tooltip = "Open Eden on the chosen terrain and join with an invite code";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMRejoin : ctrlButton {
            idc = 313998;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 70 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 58 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Rejoin last";
            action = "['mmRejoin'] call EEM_fnc_dockAct;";
            tooltip = "Open Eden and join the session you were in last time";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMHost : ctrlButton {
            idc = 313999;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 64 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Host on terrain";
            action = "['mmHost'] call EEM_fnc_dockAct;";
            tooltip = "Open Eden on the chosen terrain and host a new public session";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {1, 0.69, 0, 1};
            colorBackgroundActive[] = {1, 0.776, 0.251, 1};
            colorBackgroundFocused[] = {1, 0.776, 0.251, 1};
            colorFocused[] = {1, 0.776, 0.251, 1};
            colorBackgroundDisabled[] = {0.71, 0.49, 0, 0.35};
            colorText[] = {0.106, 0.114, 0.09, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMEden : ctrlButton {
            idc = 314000;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 36 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 64 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Open in Eden";
            action = "['mmEden'] call EEM_fnc_dockAct;";
            tooltip = "Open Eden on the chosen terrain without a session";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMRefresh : ctrlButton {
            idc = 314001;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 70 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 64 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Refresh";
            action = "['mmRefresh'] call EEM_fnc_dockAct;";
            tooltip = "Ask the server for its public sessions again";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMConnect : ctrlButton {
            idc = 314002;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 70 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Connect";
            action = "['mmConnect'] call EEM_fnc_dockAct;";
            tooltip = "Connect to the EEM server to list its sessions";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMServer : ctrlButton {
            idc = 314003;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 36 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 70 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Server...";
            action = "['mmServer'] call EEM_fnc_dockAct;";
            tooltip = "Change the address of the EEM server";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMCmd : ctrlButton {
            idc = 314004;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 70 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 70 * (pixelH * pixelGrid * 0.50)";
            w = "32 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Command line...";
            action = "['mmCmd'] call EEM_fnc_dockAct;";
            tooltip = "Type an EEM command (help lists them)";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMFoot : ctrlStatic {
            idc = 314005;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 2 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 76.5 * (pixelH * pixelGrid * 0.50)";
            w = "66 * (pixelW * pixelGrid * 0.50)";
            h = "10 * (pixelH * pixelGrid * 0.50)";
            text = "";
            style = "0x10 + 0x200";
            sizeEx = "2.8 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorText[] = {0.659, 0.643, 0.576, 1};
        };
        class EEM_MMAbout : ctrlButton {
            idc = 314006;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 70 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 76.5 * (pixelH * pixelGrid * 0.50)";
            w = "15.5 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Credits";
            action = "['about'] call EEM_fnc_dockAct;";
            tooltip = "Version, author, licence";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
        class EEM_MMClose : ctrlButton {
            idc = 314007;
            x = "safezoneX + safezoneW / 2 - 52 * (pixelW * pixelGrid * 0.50) + 86.5 * (pixelW * pixelGrid * 0.50)";
            y = "safezoneY + safezoneH / 2 - 44 * (pixelH * pixelGrid * 0.50) + 76.5 * (pixelH * pixelGrid * 0.50)";
            w = "15.5 * (pixelW * pixelGrid * 0.50)";
            h = "5 * (pixelH * pixelGrid * 0.50)";
            text = "Close";
            action = "['mmClose'] call EEM_fnc_dockAct;";
            tooltip = "Close this window";
            sizeEx = "3 * (1 / (getResolution select 3)) * pixelGrid * 0.5";
            colorBackground[] = {0.165, 0.18, 0.133, 1};
            colorBackgroundActive[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundFocused[] = {0.239, 0.271, 0.204, 1};
            colorFocused[] = {0.239, 0.271, 0.204, 1};
            colorBackgroundDisabled[] = {0.098, 0.11, 0.078, 1};
            colorText[] = {1, 0.973, 0.933, 1};
            colorDisabled[] = {0.561, 0.549, 0.486, 1};
        };
    };
};
// EEM-UI-END>>
