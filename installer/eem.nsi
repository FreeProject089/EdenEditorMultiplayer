; EEM - Windows installer (NSIS 3, unicode), machine-wide, needs administrator rights. Built by tools/build_all.cjs:
;
;   makensis /DVERSION=0.3.0 /DSTAGE=<dist\.stage> /DOUTFILE=<dist\EEM-0.3.0-setup.exe> /DICON=installer\eem.ico /DART=installer\art installer\eem.nsi
;
; STAGE\app is the install tree (EEM.exe, build\@EEM, docs, legal, setup, ...); STAGE\license_en.txt / license_fr.txt
; are the licence pages. The same STAGE\app\build\@EEM is copied into the Arma 3 folder as @EEM.
;
; The per-user, no-admin installer is dist\EEM-<v>-installer.exe (BetterInstaller); this one stays for
; machine-wide installs and because it can do what BetterInstaller cannot: write into the Arma 3 folder and
; add the firewall rule in one elevated run.
;
; What it does
;   1. shows the Terms of Use and Privacy Policy (accept to continue; EN or FR following the Windows language);
;   2. finds Arma 3 (Bohemia key, Steam registry, every library in libraryfolders.vdf) and lets the user
;      browse when nothing is found;
;   3. installs the app + server to Program Files\EEM and the mod to <Arma 3>\@EEM;
;   4. optional components, all OFF by default: Windows Firewall rule (TCP 8090), cloudflared (official release,
;      SHA-256 checked), desktop shortcut;
;   5. Start menu shortcuts, Add/Remove Programs entry, uninstaller. Upgrading over 0.3.x removes stale files.
;
; Silent install:  setup.exe /S /ACCEPT=1 /ARMA="D:\Games\Arma 3" [/FIREWALL=1] [/CLOUDFLARED=1] [/DESKTOP=0] /D=C:\Where\EEM
;   /ACCEPT=1       you accept docs\legal\TERMS.md and PRIVACY.md. REQUIRED with /S: exit code 11 without it.
;   /ARMA=<dir>     explicit Arma 3 folder, skips detection.
;   /FIREWALL=1     add the Windows Firewall rule (inbound TCP 8090, private and domain networks).
;   /CLOUDFLARED=1  download cloudflared into <install>\tools (needs internet).
;   /DESKTOP=0      no desktop shortcut (default: created).      /D= must be the LAST argument.
;   Without a usable Arma 3 folder a silent install skips the mod and says so in the log.
;   Uninstall silently: "Uninstall EEM.exe" /S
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
!define FWRULE "EEM server TCP 8090"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"
!include "x64.nsh"
!include "Sections.nsh"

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
!ifdef ART
  !define MUI_HEADERIMAGE
  !define MUI_HEADERIMAGE_BITMAP "${ART}\header.bmp"
  !define MUI_HEADERIMAGE_RIGHT
  !define MUI_WELCOMEFINISHPAGE_BITMAP "${ART}\welcome.bmp"
  !define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ART}\welcome.bmp"
!endif
!define MUI_ABORTWARNING

; --- welcome
!define MUI_WELCOMEPAGE_TITLE "EEM ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Eden Editor Multiplayer: several people edit the same Arma 3 mission in Eden, live.$\r$\n$\r$\nThis setup installs the EEM app and server and the @EEM mod, finds Arma 3, and offers the optional parts (firewall rule, cloudflared tunnel client).$\r$\n$\r$\nUnsigned test build: Windows SmartScreen will warn. Click Next to read the terms."
!insertmacro MUI_PAGE_WELCOME

; --- terms (accept to continue)
!define MUI_LICENSEPAGE_CHECKBOX
!define MUI_PAGE_HEADER_TEXT "Terms of Use and Privacy Policy"
!define MUI_PAGE_HEADER_SUBTEXT "Template texts, not legal advice. Accept to continue."
!define MUI_LICENSEPAGE_CHECKBOX_TEXT "I have read and accept the Terms of Use and the Privacy Policy"
!insertmacro MUI_PAGE_LICENSE "$(TermsLic)"

; --- components + folders
!insertmacro MUI_PAGE_COMPONENTS
!define MUI_PAGE_HEADER_TEXT "Install folder"
!define MUI_PAGE_HEADER_SUBTEXT "Where EEM.exe and its documentation go."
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

; --- finish: launch EEM, open the guide, link to the legal texts
!define MUI_FINISHPAGE_RUN "$INSTDIR\EEM.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch EEM"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\docs\GUIDE.md"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Open the quick-start guide"
!define MUI_FINISHPAGE_LINK "Terms of Use and Privacy Policy (legal folder)"
!define MUI_FINISHPAGE_LINK_LOCATION "$INSTDIR\legal"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "French"

LicenseLangString TermsLic ${LANG_ENGLISH} "${STAGE}\license_en.txt"
LicenseLangString TermsLic ${LANG_FRENCH} "${STAGE}\license_fr.txt"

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

Function DetectArmaReg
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

; Registry first (Bohemia, Steam, every Steam library), then a bounded probe of the usual folders on every FIXED drive:
; X:\SteamLibrary, X:\Steam, X:\Program Files (x86)\Steam, X:\Games. With several installs the registry/Steam main one wins
; and the "Arma 3 folder" page lets the user browse to another (the PowerShell scripts and the launcher show a full list).
Function ScanDrive
  ; $9 = drive root like "D:\"
  ${If} $ArmaDir == ""
    ${ForEach} $R5 0 5 + 1
      ${If} $R5 == 0
        StrCpy $R6 "$9SteamLibrary\steamapps\common\Arma 3"
      ${ElseIf} $R5 == 1
        StrCpy $R6 "$9Steam\steamapps\common\Arma 3"
      ${ElseIf} $R5 == 2
        StrCpy $R6 "$9Program Files (x86)\Steam\steamapps\common\Arma 3"
      ${ElseIf} $R5 == 3
        StrCpy $R6 "$9Program Files\Steam\steamapps\common\Arma 3"
      ${ElseIf} $R5 == 4
        StrCpy $R6 "$9Games\Arma 3"
      ${Else}
        StrCpy $R6 "$9Arma 3"
      ${EndIf}
      ${If} ${FileExists} "$R6\arma3_x64.exe"
        StrCpy $ArmaDir $R6
        ${Break}
      ${EndIf}
    ${Next}
  ${EndIf}
  Push 0
FunctionEnd

Function DetectArma
  Call DetectArmaReg
  ${If} $ArmaDir == ""
    ${GetDrives} "HDD" "ScanDrive"
  ${EndIf}
FunctionEnd

Function .onInit
  SetRegView 64
  ${If} $INSTDIR == ""
    StrCpy $INSTDIR "$PROGRAMFILES64\EEM"
  ${EndIf}
  Call DetectArma

  ; consent is never assumed: a silent install has to say it accepts the terms
  ${If} ${Silent}
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/ACCEPT=" $R1
    ${If} ${Errors}
    ${OrIf} $R1 != "1"
      SetErrorLevel 11
      Abort
    ${EndIf}
  ${EndIf}

  Call ApplyOptionalFlags
FunctionEnd

Function ArmaPageLeave
  ${IfNot} ${FileExists} "$ArmaDir\arma3_x64.exe"
    MessageBox MB_YESNO|MB_ICONEXCLAMATION "arma3_x64.exe was not found in:$\r$\n$ArmaDir$\r$\n$\r$\nInstall @EEM there anyway?" IDYES ok
    Abort
    ok:
  ${EndIf}
FunctionEnd

; --------------------------------------------------------------------------- install

Section "EEM app and server" SecApp
  SectionIn RO
  SetRegView 64
  SetShellVarContext all

  ; upgrade: a running EEM.exe would keep serving its old pages and lock the file
  nsExec::Exec 'taskkill /im EEM.exe /f'
  ; the sidecar (runtime-node) leaves by itself a few seconds after its parent: wait before files are replaced
  Sleep 4000
  ; upgrade over 0.3.x / older: files that no longer exist in this version
  Delete "$INSTDIR\eem-launcher.exe"
  Delete "$INSTDIR\eem-launcher-win-x64.exe"
  Delete "$INSTDIR\uninstall.bat"
  Delete "$INSTDIR\eem.ico"

  SetOutPath "$INSTDIR"
  File /r "${STAGE}\app\*.*"
  WriteUninstaller "$INSTDIR\Uninstall EEM.exe"

  WriteRegStr HKLM "${REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${REGKEY}" "Version" "${VERSION}"

  CreateDirectory "$SMPROGRAMS\EEM"
  ${If} $ArmaDir != ""
    CreateShortcut "$SMPROGRAMS\EEM\EEM Launcher.lnk" "$INSTDIR\EEM.exe" '--arma "$ArmaDir\arma3_x64.exe"' "$INSTDIR\EEM.exe" 0
  ${Else}
    CreateShortcut "$SMPROGRAMS\EEM\EEM Launcher.lnk" "$INSTDIR\EEM.exe" "" "$INSTDIR\EEM.exe" 0
  ${EndIf}
  ; LAN host: binds the network, prints the share address and the admin token it generated
  CreateShortcut "$SMPROGRAMS\EEM\EEM Server (host a session).lnk" "$INSTDIR\EEM.exe" "--eem-server --host" "$INSTDIR\EEM.exe" 0
  CreateShortcut "$SMPROGRAMS\EEM\EEM Documentation.lnk" "$INSTDIR\docs"
  CreateShortcut "$SMPROGRAMS\EEM\Terms and Privacy.lnk" "$INSTDIR\legal"
  CreateShortcut "$SMPROGRAMS\EEM\Uninstall EEM.lnk" "$INSTDIR\Uninstall EEM.exe"

  WriteRegStr HKLM "${UNINSTKEY}" "DisplayName" "EEM - Eden Editor Multiplayer"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINSTKEY}" "Publisher" "EEM"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\EEM.exe,0"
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

Section /o "Windows Firewall rule for the server (TCP 8090)" SecFw
  SetRegView 64
  ; private and domain networks only, for EEM.exe: other PCs on your network can join a session you host
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${FWRULE}"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${FWRULE}" dir=in action=allow protocol=TCP localport=8090 program="$INSTDIR\EEM.exe" profile=private,domain'
  Pop $0
  DetailPrint "Firewall rule (netsh exit code $0)"
SectionEnd

Section /o "cloudflared tunnel client (downloads about 53 MB)" SecCf
  SetRegView 64
  ; the same script the BetterInstaller setup offers: official GitHub release, SHA-256 pinned in the script
  DetailPrint "Downloading cloudflared (official release, checked against a pinned SHA-256)..."
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\setup\get-cloudflared.ps1" -Yes -InstallDir "$INSTDIR"'
  Pop $0
  ${If} $0 != 0
    DetailPrint "cloudflared was not installed (exit code $0). EEM works without it; run setup\get-cloudflared.cmd later."
  ${EndIf}
SectionEnd

Section "Desktop shortcut (EEM)" SecDesk
  SetShellVarContext all
  Delete "$DESKTOP\EEM Launcher.lnk"
  CreateShortcut "$DESKTOP\EEM.lnk" "$INSTDIR\EEM.exe" "" "$INSTDIR\EEM.exe" 0
SectionEnd

; (defined after the sections: it needs their ids)
Function ApplyOptionalFlags
  ; the desktop shortcut is ON by default (/DESKTOP=0 turns it off); the other extras are OFF unless asked for
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/FIREWALL=" $R1
  ${If} $R1 == "1"
    !insertmacro SelectSection ${SecFw}
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/CLOUDFLARED=" $R1
  ${If} $R1 == "1"
    !insertmacro SelectSection ${SecCf}
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/DESKTOP=" $R1
  ${If} $R1 == "0"
    !insertmacro UnselectSection ${SecDesk}
  ${EndIf}
FunctionEnd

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
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} "EEM.exe (launcher, server dashboard and session server in one file), the documentation and the legal texts."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMod} "The Arma 3 mod, copied to <Arma 3>\@EEM. Start Arma with -mod=@EEM (the launcher does it for you)."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecFw} "Lets other PCs on your private network reach a session you host (inbound TCP 8090, for EEM.exe only). Off by default."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCf} "Optional tunnel client to reach your server over the internet without opening a router port. Downloaded from Cloudflare's official release and verified. Off by default."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesk} "A shortcut to EEM on the desktop."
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

  ; the firewall rule, if it was added (harmless when it was not)
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${FWRULE}"'
  Pop $0

  Delete "$SMPROGRAMS\EEM\EEM Launcher.lnk"
  Delete "$SMPROGRAMS\EEM\EEM Server (host a session).lnk"
  Delete "$SMPROGRAMS\EEM\EEM Documentation.lnk"
  Delete "$SMPROGRAMS\EEM\Terms and Privacy.lnk"
  Delete "$SMPROGRAMS\EEM\Uninstall EEM.lnk"
  RMDir "$SMPROGRAMS\EEM"
  Delete "$DESKTOP\EEM Launcher.lnk"
  Delete "$DESKTOP\EEM.lnk"

  ; only what we installed, never a recursive delete of a folder the user picked
  RMDir /r "$INSTDIR\launcher"
  RMDir /r "$INSTDIR\runtime"
  Delete "$INSTDIR\eem-launcher.js"
  RMDir /r "$INSTDIR\build"
  RMDir /r "$INSTDIR\docs"
  RMDir /r "$INSTDIR\legal"
  RMDir /r "$INSTDIR\setup"
  RMDir /r "$INSTDIR\tools"
  Delete "$INSTDIR\EEM.exe"
  Delete "$INSTDIR\eem-server.cmd"
  Delete "$INSTDIR\eem-server.example.json"
  Delete "$INSTDIR\version.json"
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\arma-dir.txt"
  Delete "$INSTDIR\Uninstall EEM.exe"
  RMDir "$INSTDIR"

  DeleteRegKey HKLM "${UNINSTKEY}"
  DeleteRegKey HKLM "${REGKEY}"
SectionEnd
