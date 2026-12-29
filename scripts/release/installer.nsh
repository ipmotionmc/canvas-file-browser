; Included in the Windows installer by windows.mjs.
;
; The app starts a downloaded update with /S, so nothing used to be on screen between its window closing and
; opening again. When the person asked for the restart (--updated --force-run), show the installer's progress
; page on its own instead: no questions, and the app opens when it is done. An app that is only being closed
; still updates silently. The new installer decides this, so it also works for the versions already out there.
;
; An install for all users keeps the silent way, because Windows asks for its permission first.
!macro customInit
  ${if} ${isUpdated}
  ${andIf} ${isForceRun}
  ${andIf} $installMode == "CurrentUser"
    SetSilent normal
  ${endif}
!macroend

!macro customInstallMode
  ${if} ${isUpdated}
  ${andIf} $installMode == "CurrentUser"
    StrCpy $isForceCurrentInstall "1"
  ${endif}
!macroend

!macro customPageAfterChangeDir
  Function showUpdateProgress
    ${if} ${isUpdated}
      !insertmacro MUI_HEADER_TEXT "${PRODUCT_NAME} ${VERSION}" "$(installing)"
      BringToFront
    ${endif}
  FunctionEnd
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW showUpdateProgress
!macroend

!macro customFinishPage
  Function StartApp
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  FunctionEnd
  Function finishUpdate
    ${if} ${isUpdated}
      HideWindow
      ${if} ${isForceRun}
        ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"
      ${endif}
      Abort
    ${endif}
  FunctionEnd
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_PAGE_CUSTOMFUNCTION_PRE finishUpdate
  !insertmacro MUI_PAGE_FINISH
!macroend
