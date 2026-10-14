; EEM - Windows installer (NSIS 3, unicode). Built by tools/build_all.cjs:
;
;   makensis /DVERSION=0.3.0 /DSTAGE=<dist\.stage> /DOUTFILE=<dist\EEM-0.3.0-setup.exe> installer\eem.nsi
;
; STAGE\app is the install tree (eem-launcher.exe, launcher\src\ui, build\@EEM, docs, ...).
; The same STAGE\app\build\@EEM is copied into the Arma 3 folder as @EEM.
;
; What it does
;   1. finds Arma 3 (Bohemia key, Steam registry, every library in libraryfolders.vdf) and lets
;      the user pick the folder when nothing is found;
;   2. installs the mod to <Arma 3>\@EEM, the launcher + server to Program Files\EEM;
;   3. Start menu shortcuts, Add/Remove Programs entry, uninstaller.
;
; Silent install (used by the tests):  setup.exe /S /ARMA="D:\Games\Arma 3" /D=C:\Where\EEM
;   /ARMA=<dir>   explicit Arma 3 folder, skips detection. /D= must be the LAST argument.
;   Without a usable Arma 3 folder, a silent install skips the mod and says so in the log.
; Unsigned: SmartScreen will warn. Nothing here is signed.

Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!ifndef VERSION
  !error "pass /DVERSION=x.y.z"
!endif
!ifndef STAGE
  !error "pass /DSTAGE=<staging dir>"
!endif
!ifndef OUTFILE
  !define OUTFILE "EEM-${VERSION}-setup.exe"
!endif

!define PRODUCT "EEM"
!define REGKEY "Software\EEM"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\EEM"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"
!include "x64.nsh"

Name "EEM ${VERSION}"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\EEM"
InstallDirRegKey HKLM "${REGKEY}" "InstallDir"
RequestExecutionLevel admin
BrandingText "EEM ${VERSION} (unsigned test build)"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "EEM - Eden Editor Multiplayer"
VIAddVersionKey "FileDescription" "EEM installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

Var ArmaDir

!ifdef ICON
  !define MUI_ICON "${ICON}"
  !define MUI_UNICON "${ICON}"
!endif
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY

; second folder page: the Arma 3 folder (detected, or chosen by hand)
!define MUI_PAGE_HEADER_TEXT "Arma 3 folder"
!define MUI_PAGE_HEADER_SUBTEXT "The @EEM mod is installed next to arma3_x64.exe."
!define MUI_DIRECTORYPAGE_TEXT_TOP "Setup found (or could not find) your Arma 3 folder. It must contain arma3_x64.exe. Click Browse to pick another folder."
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "Arma 3 folder"
!define MUI_DIRECTORYPAGE_VARIABLE $ArmaDir
!define MUI_PAGE_CUSTOMFUNCTION_PRE ArmaPagePre
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE ArmaPageLeave
!insertmacro MUI_PAGE_DIRECTORY

!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "French"

; --------------------------------------------------------------------------- detection

; $0 = a Steam library root (or Steam root). Sets $ArmaDir and returns 1 in $1 when Arma 3 is in it.
Function CheckLibrary
  StrCpy $1 0
  ${If} $0 == ""
    Return
  ${EndIf}
  ${If} ${FileExists} "$0\steamapps\common\Arma 3\arma3_x64.exe"
    StrCpy $ArmaDir "$0\steamapps\common\Arma 3"
    StrCpy $1 1
  ${EndIf}
FunctionEnd

Function DetectArma
  StrCpy $ArmaDir ""

  ; explicit /ARMA= wins and disables detection (tests rely on it)
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/ARMA=" $R1
  ${IfNot} ${Errors}
    StrCpy $ArmaDir $R1
    Return
  ${EndIf}

  ; Bohemia's own key (installed by the Arma 3 launcher / Steam)
  SetRegView 32
  ReadRegStr $0 HKLM "SOFTWARE\Bohemia Interactive\Arma 3" "main"
  SetRegView 64
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\arma3_x64.exe"
    StrCpy $ArmaDir $0
    Return
  ${EndIf}

  ; Steam root: 32-bit view of HKLM, else the per-user SteamPath (forward slashes)
  SetRegView 32
  ReadRegStr $0 HKLM "SOFTWARE\Valve\Steam" "InstallPath"
  SetRegView 64
  ${If} $0 == ""
    ReadRegStr $0 HKCU "Software\Valve\Steam" "SteamPath"
    ${WordReplace} $0 "/" "\" "+*" $0
  ${EndIf}
  ${If} $0 == ""
    Return
  ${EndIf}
  StrCpy $R9 $0

  Call CheckLibrary
  ${If} $1 == 1
    Return
  ${EndIf}

  ; every other library: "path"  "D:\\SteamLibrary" lines of libraryfolders.vdf
  ClearErrors
  FileOpen $2 "$R9\steamapps\libraryfolders.vdf" r
  ${If} ${Errors}
    Return
  ${EndIf}
  vdf_loop:
    ClearErrors
    FileRead $2 $3
    ${If} ${Errors}
      Goto vdf_done
    ${EndIf}
    ${WordFind} $3 '"' "+2" $4
    ${If} $4 == "path"
      ${WordFind} $3 '"' "+4" $5
      ${WordReplace} $5 "\\" "\" "+*" $0
      Call CheckLibrary
      ${If} $1 == 1
        Goto vdf_done
      ${EndIf}
    ${EndIf}
    Goto vdf_loop
  vdf_done:
  FileClose $2
FunctionEnd

Function .onInit
  SetRegView 64
  ${If} $INSTDIR == ""
    StrCpy $INSTDIR "$PROGRAMFILES64\EEM"
  ${EndIf}
  Call DetectArma
FunctionEnd

Function ArmaPageLeave
  ${IfNot} ${FileExists} "$ArmaDir\arma3_x64.exe"
    MessageBox MB_YESNO|MB_ICONEXCLAMATION "arma3_x64.exe was not found in:$\r$\n$ArmaDir$\r$\n$\r$\nInstall @EEM there anyway?" IDYES ok
    Abort
    ok:
  ${EndIf}
FunctionEnd

; --------------------------------------------------------------------------- install

Section "EEM launcher and server" SecApp
  SectionIn RO
  SetRegView 64
  SetShellVarContext all
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\app\*.*"
  WriteUninstaller "$INSTDIR\Uninstall EEM.exe"

  WriteRegStr HKLM "${REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${REGKEY}" "Version" "${VERSION}"

  CreateDirectory "$SMPROGRAMS\EEM"
  ${If} $ArmaDir != ""
    CreateShortcut "$SMPROGRAMS\EEM\EEM Launcher.lnk" "$INSTDIR\eem-launcher.exe" '--arma "$ArmaDir\arma3_x64.exe"' "$INSTDIR\eem-launcher.exe" 0
  ${Else}
    CreateShortcut "$SMPROGRAMS\EEM\EEM Launcher.lnk" "$INSTDIR\eem-launcher.exe" "" "$INSTDIR\eem-launcher.exe" 0
  ${EndIf}
  ; LAN host: binds the network, prints the share address and the admin token it generated
  CreateShortcut "$SMPROGRAMS\EEM\EEM Server (host a session).lnk" "$INSTDIR\eem-launcher.exe" "--eem-server --host" "$INSTDIR\eem-launcher.exe" 0
  CreateShortcut "$SMPROGRAMS\EEM\EEM Documentation.lnk" "$INSTDIR\docs"
  CreateShortcut "$SMPROGRAMS\EEM\Uninstall EEM.lnk" "$INSTDIR\Uninstall EEM.exe"

  WriteRegStr HKLM "${UNINSTKEY}" "DisplayName" "EEM - Eden Editor Multiplayer"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINSTKEY}" "Publisher" "EEM"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\eem-launcher.exe,0"
  WriteRegStr HKLM "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall EEM.exe"'
  WriteRegStr HKLM "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall EEM.exe" /S'
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKLM "${UNINSTKEY}" "EstimatedSize" $0
SectionEnd

Section "EEM mod for Arma 3 (@EEM)" SecMod
  SetRegView 64
  ${If} $ArmaDir == ""
    DetailPrint "No Arma 3 folder: @EEM not installed. The launcher can install it later (Install / update)."
    Goto done
  ${EndIf}
  ${IfNot} ${FileExists} "$ArmaDir\arma3_x64.exe"
  ${AndIf} ${Silent}
    DetailPrint "arma3_x64.exe not found in $ArmaDir: @EEM not installed (silent mode)."
    Goto done
  ${EndIf}
  SetOutPath "$ArmaDir\@EEM"
  File /r "${STAGE}\app\build\@EEM\*.*"
  WriteRegStr HKLM "${REGKEY}" "ArmaDir" "$ArmaDir"
  ; a copy next to the program: the uninstaller reads it when the registry value is missing
  FileOpen $0 "$INSTDIR\arma-dir.txt" w
  FileWrite $0 "$ArmaDir"
  FileClose $0
  DetailPrint "@EEM installed in $ArmaDir\@EEM"
  done:
SectionEnd

; (defined after the sections: it needs ${SecMod})
Function ArmaPagePre
  ; skipped when the mod component is unticked
  SectionGetFlags ${SecMod} $0
  IntOp $0 $0 & ${SF_SELECTED}
  ${If} $0 == 0
    Abort
  ${EndIf}
FunctionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} "The launcher (browser UI) and the session server, with their documentation."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMod} "The Arma 3 mod, copied to <Arma 3>\@EEM. Start Arma with -mod=@EEM (the launcher does it for you)."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; --------------------------------------------------------------------------- uninstall

Section "Uninstall"
  SetRegView 64
  SetShellVarContext all

  ReadRegStr $0 HKLM "${REGKEY}" "ArmaDir"
  ${If} $0 == ""
    ClearErrors
    FileOpen $1 "$INSTDIR\arma-dir.txt" r
    ${IfNot} ${Errors}
      FileRead $1 $0
      FileClose $1
    ${EndIf}
  ${EndIf}
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\@EEM\mod.cpp"
    ; the folder is named @EEM and holds our mod.cpp: it is ours
    RMDir /r "$0\@EEM"
  ${EndIf}

  Delete "$SMPROGRAMS\EEM\EEM Launcher.lnk"
  Delete "$SMPROGRAMS\EEM\EEM Server (host a session).lnk"
  Delete "$SMPROGRAMS\EEM\EEM Documentation.lnk"
  Delete "$SMPROGRAMS\EEM\Uninstall EEM.lnk"
  RMDir "$SMPROGRAMS\EEM"

  ; only what we installed, never a recursive delete of a folder the user picked
  RMDir /r "$INSTDIR\launcher"
  RMDir /r "$INSTDIR\build"
  RMDir /r "$INSTDIR\docs"
  Delete "$INSTDIR\eem-launcher.exe"
  Delete "$INSTDIR\eem-server.cmd"
  Delete "$INSTDIR\eem-server.example.json"
  Delete "$INSTDIR\version.json"
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\arma-dir.txt"
  Delete "$INSTDIR\Uninstall EEM.exe"
  RMDir "$INSTDIR"

  DeleteRegKey HKLM "${UNINSTKEY}"
  DeleteRegKey HKLM "${REGKEY}"
SectionEnd
