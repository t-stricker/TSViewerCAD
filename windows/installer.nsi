; Installer pro Benutzer, ohne Adminrechte. Aufruf über build-windows.sh
Unicode true
!include "MUI2.nsh"
!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\TSViewerCAD"
Name "TSViewerCAD"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\TSViewerCAD"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "TSViewerCAD"
VIAddVersionKey "FileDescription" "TSViewerCAD Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "GPL-3.0"
!define MUI_ICON "app.ico"
!define MUI_UNICON "app.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\TSViewerCAD.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "German"

; Läuft die App noch, ist die EXE gesperrt
!macro WaitClosed un
Function ${un}WaitClosed
  retry:
    IfFileExists "$INSTDIR\TSViewerCAD.exe" 0 done
    ClearErrors
    FileOpen $0 "$INSTDIR\TSViewerCAD.exe" a
    IfErrors 0 free
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "TSViewerCAD läuft noch. Bitte alle Fenster schließen." /SD IDCANCEL IDRETRY retry
    Abort
  free:
    FileClose $0
  done:
FunctionEnd
!macroend
!insertmacro WaitClosed ""
!insertmacro WaitClosed "un."

Section
  Call WaitClosed
  RMDir /r "$INSTDIR\web"
  SetOutPath "$INSTDIR"
  File /r "${SRC}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\TSViewerCAD.lnk" "$INSTDIR\TSViewerCAD.exe"
  ExecWait '"$INSTDIR\TSViewerCAD.exe" --register'
  WriteRegStr HKCU "${UNINST}" "DisplayName" "TSViewerCAD"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\TSViewerCAD.exe"
  WriteRegStr HKCU "${UNINST}" "Publisher" "TSViewerCAD"
  WriteRegStr HKCU "${UNINST}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Call un.WaitClosed
  ExecWait '"$INSTDIR\TSViewerCAD.exe" --unregister'
  RMDir /r "$INSTDIR\web"
  RMDir /r "$INSTDIR\runtimes"
  Delete "$INSTDIR\TSViewerCAD.exe"
  Delete "$INSTDIR\TSViewerCAD.exe.config"
  Delete "$INSTDIR\Microsoft.Web.WebView2.*"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\LICENSE.WebView2.txt"
  Delete "$INSTDIR\THIRD_PARTY_NOTICES.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\TSViewerCAD.lnk"
  RMDir /r "$LOCALAPPDATA\TSViewerCAD"
  DeleteRegKey HKCU "${UNINST}"
SectionEnd
