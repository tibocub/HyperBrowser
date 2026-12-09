; Hyperscape-Windows.exe: copies the folder `npm run build` made into a place the person chooses, with the shortcuts they tick.
; Per user (no admin): Hyperscape updates itself by swapping its whole folder (docs/packaging.md), which needs a folder the
; person can write. The uninstaller lives outside that folder for the same reason: an update would delete it.
; Made by scripts/installer.js: /DVersion=x.y.z /DSource=<folder> /DOutput=<folder>
#define Name "Hyperscape"

[Setup]
AppId={{7B3E5C1A-4D2F-4A9B-9E61-2C8F0D5A7E13}
AppName={#Name}
AppVersion={#Version}
AppPublisher={#Name}
DefaultDirName={localappdata}\Programs\{#Name}
UsePreviousAppDir=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallFilesDir={localappdata}\{#Name}-Setup
UninstallDisplayIcon={app}\{#Name}.exe
OutputDir={#Output}
OutputBaseFilename={#Name}-Windows
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"
Name: "startmenuicon"; Description: "Create a &Start menu shortcut"

[Files]
Source: "{#Source}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autodesktop}\{#Name}"; Filename: "{app}\{#Name}.exe"; Tasks: desktopicon
Name: "{autoprograms}\{#Name}"; Filename: "{app}\{#Name}.exe"; Tasks: startmenuicon

[Run]
Filename: "{app}\{#Name}.exe"; Description: "Start {#Name}"; Flags: nowait postinstall skipifsilent

; What an update leaves: the folder it swapped in, and the one it downloads beside it
[UninstallDelete]
Type: filesandordirs; Name: "{app}"
Type: filesandordirs; Name: "{app}.update"

[Code]
// The identities, sites and settings are not the program's: they are kept unless the person says so (never in a silent uninstall)
procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if (Step = usPostUninstall) and not UninstallSilent() then
    if MsgBox('Also delete your Hyperscape data (identities, contacts, sites and settings)? This cannot be undone.' + #13#10 + 'Choose No to keep it for a later install.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      DelTree(ExpandConstant('{userappdata}\{#Name}'), True, True, True);
end;
