; Inno Setup script for the headless Sinan server on Windows.
; Node.js 22+ is required and is NOT bundled (server edition invariant).
; Build from the repo root after staging server.cjs + dist into staging/.

#define AppName "Sinan Server"
#ifndef AppVersion
  #define AppVersion "0.7.0-beta.8"
#endif

[Setup]
AppId={{7A5B4A2E-8F31-4E7B-9C21-6D2E1F3A9B44}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher="Sinan"
DefaultDirName={autopf}\Sinan
DefaultGroupName={#AppName}
OutputDir=..\artifacts
OutputBaseFilename=sinan-server-{#AppVersion}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\staging\node.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\staging\server.cjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\staging\dist\*"; DestDir: "{app}\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\staging\.env.example"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\staging\install-service-windows.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\staging\start.cmd"; DestDir: "{app}"; Flags: ignoreversion

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-service-windows.ps1"""; StatusMsg: "Registering SinanHub scheduled task and Tailscale Serve..."

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-ExecutionPolicy Bypass -File ""{app}\install-service-windows.ps1"" -Uninstall"; Flags: runhidden

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
begin
  if not Exec('cmd.exe', '/c node -e "process.exit(+process.versions.node.split(''.'')[0]>=22?0:1)"', '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or (ExitCode <> 0) then
    Result := 'Sinan Server requires Node.js 22 or newer. Install it from https://nodejs.org/ and rerun this installer.'
  else
    Result := '';
end;
