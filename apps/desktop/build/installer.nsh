; Included by electron-builder in the installer it packs (electron-builder.yml, `nsis.include`).
; The installer refuses to install a Scia older than the one installed (docs/adr/0018), and tells
; a Scia that runs that its session ends before it ends it (#13). It has Windows offer Scia for
; .torrent files, and never makes it their program (docs/adr/0033); and for magnets, whose program
; it is only while no other is (docs/adr/0041).
!ifndef BUILD_UNINSTALLER

!include LogicLib.nsh

; Windows' ERROR_PRODUCT_VERSION: "Another version of this product is already installed."
!define SCIA_REFUSED_EXIT_CODE 1638

Var SciaSeparator
Var SciaHead
Var SciaRest
Var SciaFound
Var SciaIndex
Var SciaChar
Var SciaNumber
Var SciaCount
Var SciaVersion
Var SciaCore
Var SciaPre
Var SciaHasPre
Var SciaBuild
Var SciaHasBuild
Var SciaSet
Var SciaAll
Var SciaReadable
Var SciaCoreA
Var SciaPreA
Var SciaHasPreA
Var SciaCoreB
Var SciaPreB
Var SciaHasPreB
Var SciaListA
Var SciaListB
Var SciaMoreA
Var SciaMoreB
Var SciaHeadA
Var SciaHeadB
Var SciaNumberA
Var SciaNumberB
Var SciaOrder
Var SciaInstalled
Var SciaThis
Var SciaRefusalText

; $SciaRest split at its first $SciaSeparator: $SciaHead before it, and $SciaFound 1 with
; $SciaRest after it when there was one, 0 with $SciaRest as it was when there was none.
Function SciaSplit
  StrCpy $SciaIndex 0
  ${Do}
    StrCpy $SciaChar $SciaRest 1 $SciaIndex
    ${If} $SciaChar == ""
      StrCpy $SciaHead $SciaRest
      StrCpy $SciaFound 0
      Return
    ${EndIf}
    ${If} $SciaChar == $SciaSeparator
      StrCpy $SciaHead $SciaRest $SciaIndex
      IntOp $SciaIndex $SciaIndex + 1
      StrCpy $SciaRest $SciaRest "" $SciaIndex
      StrCpy $SciaFound 1
      Return
    ${EndIf}
    IntOp $SciaIndex $SciaIndex + 1
  ${Loop}
FunctionEnd

; $SciaNumber 1 when $SciaHead is a number as semver writes one: digits, no leading zero. A
; prerelease can hold "-1", which is a word. IntOp reads 32 bits, so a larger number is not one
; here, and a version that holds it is unreadable.
Function SciaIsNumber
  StrCpy $SciaNumber 0
  StrCpy $SciaChar $SciaHead 1
  ${If} $SciaHead == ""
  ${OrIf} $SciaChar == "-"
    Return
  ${EndIf}
  IntOp $SciaIndex $SciaHead + 0
  ${If} $SciaIndex S== $SciaHead
    StrCpy $SciaNumber 1
  ${EndIf}
FunctionEnd

; $SciaAll 1 when $SciaHead is not empty and every character of it is in $SciaSet. The text goes
; to the System plug-in by the stack, never inside its call: a quote in a value would end it.
Function SciaAllIn
  StrCpy $SciaAll 0
  ${If} $SciaHead == ""
    Return
  ${EndIf}
  Push $SciaSet
  Push $SciaHead
  System::Call 'shlwapi::StrSpnW(w s, w s) i .s'
  Pop $SciaIndex
  StrLen $SciaChar $SciaHead
  ${If} $SciaIndex == $SciaChar
    StrCpy $SciaAll 1
  ${EndIf}
FunctionEnd

; $SciaAll 1 when $SciaHead is an identifier semver allows after "-" or "+": [0-9A-Za-z-]+.
Function SciaIsIdentifier
  StrCpy $SciaSet "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-"
  Call SciaAllIn
FunctionEnd

; $SciaVersion read as MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]: $SciaCore, $SciaPre, $SciaHasPre,
; and $SciaReadable 1 when it is one. A prerelease identifier of digits only is a number, which
; SciaIsNumber reads, or the version is unreadable.
Function SciaRead
  StrCpy $SciaReadable 0
  StrCpy $SciaSeparator "+"
  StrCpy $SciaRest $SciaVersion
  Call SciaSplit
  StrCpy $SciaBuild $SciaRest
  StrCpy $SciaHasBuild $SciaFound
  StrCpy $SciaSeparator "-"
  StrCpy $SciaRest $SciaHead
  Call SciaSplit
  StrCpy $SciaCore $SciaHead
  StrCpy $SciaPre $SciaRest
  StrCpy $SciaHasPre $SciaFound

  StrCpy $SciaSeparator "."
  StrCpy $SciaRest $SciaCore
  ${ForEach} $SciaCount 1 3 + 1
    Call SciaSplit
    Call SciaIsNumber
    ${If} $SciaNumber == 0
      Return
    ${EndIf}
    ${If} $SciaCount < 3
    ${AndIf} $SciaFound == 0
      Return
    ${EndIf}
  ${Next}
  ${If} $SciaFound == 1
    Return
  ${EndIf}

  ${If} $SciaHasPre == 1
    StrCpy $SciaRest $SciaPre
    ${Do}
      Call SciaSplit
      Call SciaIsIdentifier
      ${If} $SciaAll == 0
        Return
      ${EndIf}
      StrCpy $SciaSet "0123456789"
      Call SciaAllIn
      ${If} $SciaAll == 1
        Call SciaIsNumber
        ${If} $SciaNumber == 0
          Return
        ${EndIf}
      ${EndIf}
    ${LoopUntil} $SciaFound == 0
  ${EndIf}

  ${If} $SciaHasBuild == 1
    StrCpy $SciaRest $SciaBuild
    ${Do}
      Call SciaSplit
      Call SciaIsIdentifier
      ${If} $SciaAll == 0
        Return
      ${EndIf}
    ${LoopUntil} $SciaFound == 0
  ${EndIf}
  StrCpy $SciaReadable 1
FunctionEnd

; $SciaListA against $SciaListB, two lists of identifiers read by SciaRead, as semver orders them:
; numbers by value and below words, words in ASCII order, a list that ends first is lower.
; $SciaOrder -1, 0 or 1. They are split at ".", the separator SciaRead leaves.
Function SciaCompareLists
  StrCpy $SciaMoreA 1
  StrCpy $SciaMoreB 1
  ${Do}
    ${If} $SciaMoreA == 0
      ${If} $SciaMoreB == 0
        StrCpy $SciaOrder 0
      ${Else}
        StrCpy $SciaOrder -1
      ${EndIf}
      Return
    ${ElseIf} $SciaMoreB == 0
      StrCpy $SciaOrder 1
      Return
    ${EndIf}

    StrCpy $SciaRest $SciaListA
    Call SciaSplit
    StrCpy $SciaHeadA $SciaHead
    StrCpy $SciaListA $SciaRest
    StrCpy $SciaMoreA $SciaFound
    Call SciaIsNumber
    StrCpy $SciaNumberA $SciaNumber

    StrCpy $SciaRest $SciaListB
    Call SciaSplit
    StrCpy $SciaHeadB $SciaHead
    StrCpy $SciaListB $SciaRest
    StrCpy $SciaMoreB $SciaFound
    Call SciaIsNumber
    StrCpy $SciaNumberB $SciaNumber

    ${If} $SciaNumberA == 1
    ${AndIf} $SciaNumberB == 1
      IntCmp $SciaHeadA $SciaHeadB same lower higher
    ${ElseIf} $SciaNumberA == 1
      Goto lower
    ${ElseIf} $SciaNumberB == 1
      Goto higher
    ${EndIf}
    ; Two words. Ordinal: by code unit, which for the ASCII that semver allows is ASCII order.
    ; CSTR_LESS_THAN 1, CSTR_EQUAL 2, CSTR_GREATER_THAN 3.
    Push $SciaHeadB
    Push $SciaHeadA
    System::Call 'kernel32::CompareStringOrdinal(w s, i -1, w s, i -1, i 0) i .s'
    Pop $SciaIndex
    IntCmp $SciaIndex 2 same lower higher
    lower:
      StrCpy $SciaOrder -1
      Return
    higher:
      StrCpy $SciaOrder 1
      Return
    same:
  ${Loop}
FunctionEnd

; In: push A, then B. Out: the order of A against B, -1, 0 or 1, and "" when either is not a
; version SciaRead reads.
Function SciaVersionOrder
  Pop $SciaVersion
  Call SciaRead
  StrCpy $SciaCoreB $SciaCore
  StrCpy $SciaPreB $SciaPre
  StrCpy $SciaHasPreB $SciaHasPre
  ${If} $SciaReadable == 1
    Pop $SciaVersion
    Call SciaRead
  ${Else}
    Pop $SciaVersion
  ${EndIf}
  ${If} $SciaReadable == 0
    Push ""
    Return
  ${EndIf}
  StrCpy $SciaCoreA $SciaCore
  StrCpy $SciaPreA $SciaPre
  StrCpy $SciaHasPreA $SciaHasPre

  StrCpy $SciaListA $SciaCoreA
  StrCpy $SciaListB $SciaCoreB
  Call SciaCompareLists
  ${If} $SciaOrder == 0
    ; A version with a prerelease is older than the same version without one.
    ${If} $SciaHasPreA == 1
      ${If} $SciaHasPreB == 1
        StrCpy $SciaListA $SciaPreA
        StrCpy $SciaListB $SciaPreB
        Call SciaCompareLists
      ${Else}
        StrCpy $SciaOrder -1
      ${EndIf}
    ${ElseIf} $SciaHasPreB == 1
      StrCpy $SciaOrder 1
    ${EndIf}
  ${EndIf}
  Push $SciaOrder
FunctionEnd

; In: push the version installed, then this installer's. Out: the words of the refusal when the
; one installed is newer, "" when this one may install.
Function SciaRefusal
  Pop $SciaThis
  Pop $SciaInstalled
  Push $SciaInstalled
  Push $SciaThis
  Call SciaVersionOrder
  Pop $SciaOrder
  ${If} $SciaOrder == 1
    Push "${PRODUCT_NAME} $SciaInstalled is already installed, and it is newer than this installer's $SciaThis. To install $SciaThis, uninstall ${PRODUCT_NAME} first: your downloads and settings are kept."
  ${Else}
    Push ""
  ${EndIf}
FunctionEnd

; Run by the installer's .onInit once it knows where Scia is installed, and before it writes,
; closes or uninstalls anything. Every installer writes its version as DisplayVersion.
!macro customInit
  ReadRegStr $SciaInstalled SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ; A first install has no value, and the read sets the error flag electron-builder's script reads.
  ClearErrors
  Push $SciaInstalled
  Push "${VERSION}"
  Call SciaRefusal
  Pop $SciaRefusalText
  ${If} $SciaRefusalText != ""
    MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "$SciaRefusalText" /SD IDOK
    SetErrorLevel ${SCIA_REFUSED_EXIT_CODE}
    Quit
  ${EndIf}
!macroend

; Windows' WM_ENDSESSION with ENDSESSION_CLOSEAPP: the session ends for this program alone, as an
; installer needs its files. The Restart Manager says the same; Electron hands it to Scia as the
; window's "session-end", with the reason "close-app".
!define SCIA_WM_ENDSESSION 0x0016
!define SCIA_ENDSESSION_CLOSEAPP 0x0001
; SendMessageTimeout's SMTO_ABORTIFHUNG, and how long a window has to take the message.
!define SCIA_ABORT_IF_HUNG 0x0002
!define SCIA_MESSAGE_LIMIT_MS 5000
; SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION: enough to read which program a process runs,
; and to wait for it to end.
!define SCIA_QUERY_AND_WAIT 0x101000
; How long, from the first message, the programs told have to end: Scia's engine has five seconds
; to stop and write its state, and is stopped after them (apps/desktop/src/server-process.ts).
!define SCIA_CLOSE_LIMIT_MS 15000
; WaitForSingleObject's answer for an object that was signalled: the process ended.
!define SCIA_WAIT_OBJECT_0 0
; Chromium's class for a top-level window: a BrowserWindow's, among others.
!define SCIA_WINDOW_CLASS "Chrome_WidgetWin_1"

Var SciaTarget
Var SciaTold
Var SciaLeft
Var SciaWindow
Var SciaPid
Var SciaProcess
Var SciaImage
Var SciaToldWindows
Var SciaToldPids
Var SciaHandles
Var SciaStarted
Var SciaRemaining
Var SciaWaitResult

; $SciaFound 1 when the text pushed last holds the text pushed before it. The text goes to the
; System plug-in by the stack, never inside its call.
Function SciaHolds
  System::Call 'shlwapi::StrStrW(w s, w s) p .s'
  Pop $SciaFound
  ${If} $SciaFound != 0
    StrCpy $SciaFound 1
  ${EndIf}
FunctionEnd

; Tells every top-level window of Chromium's class, hidden ones included, whose process runs the
; program $SciaTarget that its session ends, and keeps a handle on each such process to wait on.
; Once told, a Scia closes its window at once (#262): the walk starts again from the first window
; after each, and passes over the windows already told.
Function SciaTellWindowsOf
  StrCpy $SciaTold 0
  StrCpy $SciaToldWindows "|"
  StrCpy $SciaToldPids "|"
  StrCpy $SciaHandles ""
  StrCpy $SciaWindow ""
  ${Do}
    FindWindow $SciaWindow "${SCIA_WINDOW_CLASS}" "" "" $SciaWindow
    ${If} $SciaWindow == 0
      ${Break}
    ${EndIf}
    Push "|$SciaWindow|"
    Push $SciaToldWindows
    Call SciaHolds
    ${If} $SciaFound == 1
      ${Continue}
    ${EndIf}
    System::Call 'user32::GetWindowThreadProcessId(p $SciaWindow, *i .s)'
    Pop $SciaPid
    System::Call 'kernel32::OpenProcess(i ${SCIA_QUERY_AND_WAIT}, i 0, i $SciaPid) p .s'
    Pop $SciaProcess
    ${If} $SciaProcess == 0
      ${Continue}
    ${EndIf}
    System::Call 'kernel32::QueryFullProcessImageNameW(p $SciaProcess, i 0, w .s, *i ${NSIS_MAX_STRLEN})'
    Pop $SciaImage
    ; LogicLib's == ignores case, as Windows' paths do. A path spelled otherwise — the folder's short
    ; 8.3 name — is not taken for this one: that Scia is ended by electron-builder's check.
    ${If} $SciaImage != $SciaTarget
      System::Call 'kernel32::CloseHandle(p $SciaProcess)'
      ${Continue}
    ${EndIf}
    System::Call 'user32::SendMessageTimeoutW(p $SciaWindow, i ${SCIA_WM_ENDSESSION}, p 1, p ${SCIA_ENDSESSION_CLOSEAPP}, i ${SCIA_ABORT_IF_HUNG}, i ${SCIA_MESSAGE_LIMIT_MS}, p 0)'
    IntOp $SciaTold $SciaTold + 1
    StrCpy $SciaToldWindows "$SciaToldWindows$SciaWindow|"
    Push "|$SciaPid|"
    Push $SciaToldPids
    Call SciaHolds
    ${If} $SciaFound == 1
      System::Call 'kernel32::CloseHandle(p $SciaProcess)'
    ${Else}
      StrCpy $SciaToldPids "$SciaToldPids$SciaPid|"
      StrCpy $SciaHandles "$SciaHandles$SciaProcess "
    ${EndIf}
    StrCpy $SciaWindow ""
  ${Loop}
FunctionEnd

; Tells every window of a program running $SciaTarget that its session ends, then waits for each
; process told to end, SCIA_CLOSE_LIMIT_MS at most from the first message: a Scia told so writes
; its state, stops its engine and ends, and its downloads go on at its next start (#13). Its
; windows are no sign of it: it closes them at once (#262). $SciaTold: how many windows were told;
; $SciaLeft: how many processes told had not ended within the bound.
Function SciaEndSessionOf
  System::Call 'kernel32::GetTickCount() i .s'
  Pop $SciaStarted
  Call SciaTellWindowsOf
  StrCpy $SciaLeft 0
  StrCpy $SciaSeparator " "
  StrCpy $SciaRest $SciaHandles
  ${DoUntil} $SciaRest == ""
    Call SciaSplit
    System::Call 'kernel32::GetTickCount() i .s'
    Pop $SciaRemaining
    IntOp $SciaRemaining $SciaRemaining - $SciaStarted
    IntOp $SciaRemaining ${SCIA_CLOSE_LIMIT_MS} - $SciaRemaining
    ${If} $SciaRemaining < 0
      StrCpy $SciaRemaining 0
    ${EndIf}
    System::Call 'kernel32::WaitForSingleObject(p $SciaHead, i $SciaRemaining) i .s'
    Pop $SciaWaitResult
    ${If} $SciaWaitResult != ${SCIA_WAIT_OBJECT_0}
      IntOp $SciaLeft $SciaLeft + 1
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p $SciaHead)'
  ${Loop}
FunctionEnd

; electron-builder's own check of a running app ends it by force, with whatever it was writing. It
; is run here after Scia was told its session ends — for what is left, which it ends as before. Not
; for the update Scia installs at its own quit: that Scia has ended already. Defined only where
; electron-builder packs the installer: a program made of this include alone has none of its macros.
!ifdef PRODUCT_FILENAME
  ; What electron-builder's check needs and leaves out once a check of the app's own is defined.
  !include "getProcessInfo.nsh"
  Var pid

  !macro customCheckAppRunning
    ${IfNot} ${isUpdated}
      StrCpy $SciaTarget "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      Call SciaEndSessionOf
    ${EndIf}
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
  !macroend
!endif

!endif

; Scia among the programs of "Open with" for a .torrent file (docs/adr/0033): a type of its own,
; named beside those of other programs. The value of `.torrent` itself, which says whose the files
; are, is another program's or the person's: it is never written. electron-builder's own
; `fileAssociations` writes it.
!define SCIA_TORRENT_TYPE "${PRODUCT_NAME}.torrent"
!define SCIA_TORRENT_KEY "Software\Classes\${SCIA_TORRENT_TYPE}"
!define SCIA_TORRENT_PROGRAMS "Software\Classes\.torrent\OpenWithProgids"

; Scia among the programs of Windows' "Default apps" for a magnet (docs/adr/0041), and the program of
; magnets while no other is: a browser offers to open a magnet only where some program is.
!define SCIA_MAGNET_TYPE "${PRODUCT_NAME}.magnet"
!define SCIA_MAGNET_KEY "Software\Classes\${SCIA_MAGNET_TYPE}"
; A spec gives a scheme of its own, which opens nothing of the person who runs it.
!ifndef SCIA_MAGNET_CLASS
  !define SCIA_MAGNET_CLASS "magnet"
!endif
!define SCIA_MAGNETS_KEY "Software\Classes\${SCIA_MAGNET_CLASS}"
!define SCIA_CAPABILITIES "Software\${PRODUCT_NAME}\Capabilities"
!define SCIA_COMMAND "shell\open\command"
; Where Windows keeps the program the person chose for magnets.
!define SCIA_MAGNET_CHOICES "Software\Microsoft\Windows\Shell\Associations\UrlAssociations\${SCIA_MAGNET_CLASS}"

; An address of the scheme, opened by Scia: what the key of a scheme, or of a type for one, holds.
; A web page writes the address, and a quote in it ends the argument: past "--" what follows is no
; option of Scia's, of Electron's or of Chromium's.
!macro sciaWriteAddressKey KEY EXE
  WriteRegStr SHELL_CONTEXT "${KEY}" "" "URL:Magnet link"
  WriteRegStr SHELL_CONTEXT "${KEY}" "URL Protocol" ""
  WriteRegStr SHELL_CONTEXT "${KEY}\DefaultIcon" "" "${EXE},0"
  WriteRegStr SHELL_CONTEXT "${KEY}\${SCIA_COMMAND}" "" '"${EXE}" -- "%1"'
!macroend

; A key with nothing left in it: /ifempty asks of its keys alone, never of its values. $0 is lost.
!macro sciaDeleteEmptyKey KEY
  ClearErrors
  EnumRegValue $0 SHELL_CONTEXT "${KEY}" 0
  ${If} ${Errors}
    DeleteRegKey /ifempty SHELL_CONTEXT "${KEY}"
  ${EndIf}
!macroend

; Scia's own registration as the program of magnets taken back, and nothing of another's: its command
; is the text Scia's own type has.
!macro sciaGiveBackMagnets
  ReadRegStr $0 SHELL_CONTEXT "${SCIA_MAGNETS_KEY}\${SCIA_COMMAND}" ""
  ReadRegStr $1 SHELL_CONTEXT "${SCIA_MAGNET_KEY}\${SCIA_COMMAND}" ""
  ${If} $0 != ""
  ${AndIf} $0 == $1
    DeleteRegKey SHELL_CONTEXT "${SCIA_MAGNETS_KEY}\${SCIA_COMMAND}"
    !insertmacro sciaDeleteEmptyKey "${SCIA_MAGNETS_KEY}\shell\open"
    !insertmacro sciaDeleteEmptyKey "${SCIA_MAGNETS_KEY}\shell"
    DeleteRegKey SHELL_CONTEXT "${SCIA_MAGNETS_KEY}\DefaultIcon"
    DeleteRegValue SHELL_CONTEXT "${SCIA_MAGNETS_KEY}" "URL Protocol"
    DeleteRegValue SHELL_CONTEXT "${SCIA_MAGNETS_KEY}" ""
    !insertmacro sciaDeleteEmptyKey "${SCIA_MAGNETS_KEY}"
  ${EndIf}
!macroend

; $0 the type of the program the person chose for magnets, read in KEY, and empty when it is Scia's
; or is no longer there: a program removed leaves the choice of it.
!macro sciaReadMagnetChoice KEY
  ${If} $0 == ""
    ReadRegStr $0 HKCU "${SCIA_MAGNET_CHOICES}\${KEY}" "ProgId"
    ${If} $0 != ""
      ClearErrors
      EnumRegKey $1 HKCR $0 0
      ${If} ${Errors}
      ${OrIf} $0 == "${SCIA_MAGNET_TYPE}"
        StrCpy $0 ""
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; $0 not empty when a program registered under ROOT for "Default apps", other than Scia, opens
; magnets: one may have no command for them anywhere else, as qBittorrent's installer leaves it.
!macro sciaFindMagnetProgram ROOT
  StrCpy $1 0
  ${DoWhile} $0 == ""
    ClearErrors
    EnumRegValue $2 ${ROOT} "Software\RegisteredApplications" $1
    ${If} ${Errors}
      ${Break}
    ${EndIf}
    IntOp $1 $1 + 1
    ${If} $2 != "${PRODUCT_NAME}"
      ReadRegStr $3 ${ROOT} "Software\RegisteredApplications" $2
      ReadRegStr $0 ${ROOT} "$3\URLAssociations" "${SCIA_MAGNET_CLASS}"
    ${EndIf}
  ${Loop}
!macroend

; Scia is offered for magnets, and takes them only where no program has them: not one the person
; chose, nor one with a command for them, nor one "Default apps" lists. Asked anew at each install: a
; program that came since has them. EXE is none of $0 to $3, which this uses.
!macro sciaOfferForMagnets EXE
  Push $0
  Push $1
  Push $2
  Push $3
  !insertmacro sciaGiveBackMagnets
  !insertmacro sciaWriteAddressKey "${SCIA_MAGNET_KEY}" "${EXE}"
  WriteRegStr SHELL_CONTEXT "${SCIA_CAPABILITIES}" "ApplicationName" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "${SCIA_CAPABILITIES}" "ApplicationDescription" "A download manager"
  WriteRegStr SHELL_CONTEXT "${SCIA_CAPABILITIES}\URLAssociations" "${SCIA_MAGNET_CLASS}" "${SCIA_MAGNET_TYPE}"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "${PRODUCT_NAME}" "${SCIA_CAPABILITIES}"
  StrCpy $0 ""
  ; Windows 11 keeps the choice in the first, and earlier ones in the second alone.
  !insertmacro sciaReadMagnetChoice "UserChoiceLatest\ProgId"
  !insertmacro sciaReadMagnetChoice "UserChoice"
  ${If} $0 == ""
    ReadRegStr $0 HKCR "${SCIA_MAGNET_CLASS}\${SCIA_COMMAND}" ""
  ${EndIf}
  !insertmacro sciaFindMagnetProgram HKCU
  !insertmacro sciaFindMagnetProgram HKLM
  ${If} $0 == ""
    !insertmacro sciaWriteAddressKey "${SCIA_MAGNETS_KEY}" "${EXE}"
  ${EndIf}
  ClearErrors
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro sciaLeaveMagnets
  Push $0
  Push $1
  !insertmacro sciaGiveBackMagnets
  DeleteRegKey SHELL_CONTEXT "${SCIA_MAGNET_KEY}"
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "${PRODUCT_NAME}"
  DeleteRegKey SHELL_CONTEXT "${SCIA_CAPABILITIES}"
  !insertmacro sciaDeleteEmptyKey "Software\${PRODUCT_NAME}"
  ClearErrors
  Pop $1
  Pop $0
!macroend

; Explorer reads the programs again: SHCNE_ASSOCCHANGED.
!macro sciaProgramsChanged
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "${SCIA_TORRENT_KEY}" "" "Torrent file"
  WriteRegStr SHELL_CONTEXT "${SCIA_TORRENT_KEY}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "${SCIA_TORRENT_KEY}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHELL_CONTEXT "${SCIA_TORRENT_PROGRAMS}" "${SCIA_TORRENT_TYPE}" ""
  !insertmacro sciaOfferForMagnets "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  !insertmacro sciaProgramsChanged
!macroend

; Not by the uninstaller an update runs before it installs: one that then fails leaves Scia
; installed, and a person who chose Scia for these files or for magnets keeps it.
!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegKey SHELL_CONTEXT "${SCIA_TORRENT_KEY}"
    DeleteRegValue SHELL_CONTEXT "${SCIA_TORRENT_PROGRAMS}" "${SCIA_TORRENT_TYPE}"
    !insertmacro sciaLeaveMagnets
    !insertmacro sciaProgramsChanged
  ${EndIf}
!macroend
