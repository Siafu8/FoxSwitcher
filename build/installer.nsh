; Replace an existing FoxSwitcher installation before copying the new build.
; The application data directory is intentionally preserved by electron-builder
; (deleteAppDataOnUninstall=false), so local profiles and skills remain intact.
!macro customInit
  ; Close any running FoxSwitcher process, including portable/dev copies that
  ; share the same single-instance lock as the installed application.
  nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /F /IM FoxSwitcher.exe /T'
  Sleep 400
  IfFileExists "$INSTDIR\Uninstall FoxSwitcher.exe" 0 +4
    DetailPrint "Removing previous FoxSwitcher installation..."
    ExecWait '"$INSTDIR\Uninstall FoxSwitcher.exe" /S' $0
    Sleep 400
  ClearErrors
!macroend
