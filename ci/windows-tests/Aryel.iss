#ifndef AppVersion
  #error AppVersion must be supplied by the build command
#endif
#ifndef PayloadBytes
  #error PayloadBytes must be supplied by the build command
#endif
#define AppId "app.aryel.browser"
#define BrowserKey "Software\Clients\StartMenuInternet\Aryel"
#define Capabilities BrowserKey + "\Capabilities"
#define UrlKey "Software\Classes\Aryel.Url"

[Setup]
AppId={{B33D6983-CD81-4EB2-AA9D-9A8A0ABC4821}
AppName=Aryel
AppVersion={#AppVersion}
AppPublisher=Aryel
AppPublisherURL=https://github.com/mertandoruksahinli69-ship-it/Aryel
AppUpdatesURL=https://github.com/mertandoruksahinli69-ship-it/Aryel/releases/latest
VersionInfoVersion={#AppVersion}
VersionInfoProductName=Aryel
VersionInfoDescription=Aryel Windows Setup
DefaultDirName={localappdata}\Programs\Aryel
DefaultGroupName=Aryel
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
UsePreviousAppDir=yes
OutputDir=..\release
OutputBaseFilename=Aryel-Setup-{#AppVersion}-x64
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\Aryel.exe
Compression=lzma2/max
SolidCompression=yes
ArchiveExtraction=enhanced/nopassword
CloseApplications=yes
CloseApplicationsFilter=*.exe,*.dll,*.asar
RestartApplications=no
ChangesAssociations=yes
WizardStyle=modern

[Languages]
Name: "turkish"; MessagesFile: "compiler:Languages\Turkish.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "..\release\aryel-engine-install.7z"; DestDir: "{tmp}"; Flags: dontcopy nocompression
Source: "{tmp}\aryel-engine-install.7z"; DestDir: "{app}"; ExternalSize: {#PayloadBytes}; Flags: external extractarchive recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userprograms}\Aryel"; Filename: "{app}\Aryel.exe"; WorkingDir: "{app}"; AppUserModelID: "{#AppId}"
Name: "{userdesktop}\Aryel"; Filename: "{app}\Aryel.exe"; WorkingDir: "{app}"; AppUserModelID: "{#AppId}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "{#BrowserKey}"; ValueType: string; ValueData: "Aryel"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#BrowserKey}\DefaultIcon"; ValueType: string; ValueData: """{app}\Aryel.exe"",0"
Root: HKCU; Subkey: "{#BrowserKey}\shell\open\command"; ValueType: string; ValueData: """{app}\Aryel.exe"""
Root: HKCU; Subkey: "{#Capabilities}"; ValueType: string; ValueName: "ApplicationName"; ValueData: "Aryel"
Root: HKCU; Subkey: "{#Capabilities}"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "Aryel Web Browser"
Root: HKCU; Subkey: "{#Capabilities}"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: """{app}\Aryel.exe"",0"
Root: HKCU; Subkey: "{#Capabilities}\URLAssociations"; ValueType: string; ValueName: "http"; ValueData: "Aryel.Url"
Root: HKCU; Subkey: "{#Capabilities}\URLAssociations"; ValueType: string; ValueName: "https"; ValueData: "Aryel.Url"
Root: HKCU; Subkey: "{#Capabilities}\FileAssociations"; ValueType: string; ValueName: ".avif"; ValueData: "Aryel.AVIF"
Root: HKCU; Subkey: "{#Capabilities}\FileAssociations"; ValueType: string; ValueName: ".htm"; ValueData: "Aryel.HTML"
Root: HKCU; Subkey: "{#Capabilities}\FileAssociations"; ValueType: string; ValueName: ".html"; ValueData: "Aryel.HTML"
Root: HKCU; Subkey: "{#Capabilities}\FileAssociations"; ValueType: string; ValueName: ".pdf"; ValueData: "Aryel.PDF"
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "Aryel"; ValueData: "{#Capabilities}"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "{#UrlKey}"; ValueType: string; ValueData: "Aryel Internet Link"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#UrlKey}"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "{#UrlKey}\DefaultIcon"; ValueType: string; ValueData: """{app}\Aryel.exe"",0"
Root: HKCU; Subkey: "{#UrlKey}\shell\open\command"; ValueType: string; ValueData: """{app}\Aryel.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Classes\Aryel.AVIF"; ValueType: string; ValueData: "Aryel AVIF Image"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Aryel.AVIF\DefaultIcon"; ValueType: string; ValueData: """{app}\Aryel.exe"",0"
Root: HKCU; Subkey: "Software\Classes\Aryel.AVIF\shell\open\command"; ValueType: string; ValueData: """{app}\Aryel.exe"" --open-file ""%1"""
Root: HKCU; Subkey: "Software\Classes\Aryel.HTML"; ValueType: string; ValueData: "Aryel HTML Document"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Aryel.HTML\DefaultIcon"; ValueType: string; ValueData: """{app}\Aryel.exe"",0"
Root: HKCU; Subkey: "Software\Classes\Aryel.HTML\shell\open\command"; ValueType: string; ValueData: """{app}\Aryel.exe"" --open-file ""%1"""
Root: HKCU; Subkey: "Software\Classes\Aryel.PDF"; ValueType: string; ValueData: "Aryel PDF Document"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Aryel.PDF\DefaultIcon"; ValueType: string; ValueData: """{app}\Aryel.exe"",0"
Root: HKCU; Subkey: "Software\Classes\Aryel.PDF\shell\open\command"; ValueType: string; ValueData: """{app}\Aryel.exe"" --open-file ""%1"""
Root: HKCU; Subkey: "Software\Classes\.avif\OpenWithProgids"; ValueType: none; ValueName: "Aryel.AVIF"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\.htm\OpenWithProgids"; ValueType: none; ValueName: "Aryel.HTML"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\.html\OpenWithProgids"; ValueType: none; ValueName: "Aryel.HTML"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\.pdf\OpenWithProgids"; ValueType: none; ValueName: "Aryel.PDF"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\Aryel.exe"; ValueType: string; ValueData: "{app}\Aryel.exe"; Flags: uninsdeletekey

[Run]
Filename: "{app}\Aryel.exe"; Description: "{cm:LaunchProgram,Aryel}"; Flags: nowait postinstall skipifsilent

[Code]
procedure RegisterExtraCloseApplicationsResources;
begin
#if VER < EncodeVer(7,0,0)
  RegisterExtraCloseApplicationsResource(False, ExpandConstant('{app}\Aryel.exe'));
  RegisterExtraCloseApplicationsResource(False, ExpandConstant('{app}\resources\app.asar'));
#else
  RegisterExtraCloseApplicationsResource(ExpandConstant('{app}\Aryel.exe'));
  RegisterExtraCloseApplicationsResource(ExpandConstant('{app}\resources\app.asar'));
#endif
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  try
    if not FileExists(ExpandConstant('{tmp}\aryel-engine-install.7z')) then
      ExtractTemporaryFile('aryel-engine-install.7z');
  except
    Result := GetExceptionMessage;
  end;
end;
