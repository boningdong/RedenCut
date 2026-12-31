; Opt-in only. The regular package:win target supplies neither this include nor a helper.
!ifndef BUILD_UNINSTALLER
!macro preInit
  ; Let the rest of the wrapper inherit silent mode on a noninteractive window station.
  Push $0
  Push $1
  System::Call 'user32::GetProcessWindowStation() p.r0'
  StrCmp $0 0 rcSilent
  System::Alloc 12
  Pop $1
  StrCmp $1 0 rcSilent
  System::Call 'user32::GetUserObjectInformationW(p r0,i 1,p r1,i 12,p 0) i.r0'
  StrCmp $0 0 +2
  System::Call '*$1(i,i,i.r0)'
  System::Free $1
  IntOp $0 $0 & 1
  StrCmp $0 1 rcModeDone
  rcSilent:
  SetSilent silent
  rcModeDone:
  Pop $1
  Pop $0
!macroend

!macro customInit
  Push $0
  Push $1
  Push $2
  StrCpy $0 5102
  SetRegView 64
  ClearErrors
  ReadRegDWORD $1 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  IfErrors rcStop
  IntCmp $1 528040 rcFramework rcStop rcFramework
  rcFramework:
  InitPluginsDir
  ClearErrors
  File "/oname=$PLUGINSDIR\Prerequisite.exe" "${RC_HELPER}"
  IfErrors rcStop
  StrCpy $2 "interactive"
  IfSilent 0 +2
  StrCpy $2 "detect"
  ClearErrors
  ExecWait '"$PLUGINSDIR\Prerequisite.exe" $2' $1
  IfErrors rcStop
  ; A crash or a default zero exit must never authorize replacement.
  StrCmp $1 7110 rcReady
  StrCmp $1 1602 rcKnown
  StrCmp $1 3010 rcKnown
  IntCmp $1 5101 rcKnown rcStop
  IntCmp $1 5106 rcKnown rcKnown rcStop
  rcKnown:
  StrCpy $0 $1
  rcStop:
  SetErrorLevel $0
  Quit
  rcReady:
  Pop $2
  Pop $1
  Pop $0
!macroend
!endif
