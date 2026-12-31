# Installs Dom on Windows. One line in PowerShell, no terminal needed afterwards:
#   irm https://raw.githubusercontent.com/agarwalsoham993/dummy/mac/install.ps1 | iex
# Remove the app:  $env:CLAWD_UNINSTALL = 1; irm <same address> | iex
# Remove the app AND what it saved (settings, keys, chats, caches):  $env:CLAWD_PURGE = 1; irm <same address> | iex
#
# It gets the code into %LOCALAPPDATA%\Dom, installs its packages there, builds it and adds Dom to the Start menu.
# Nothing needs administrator rights. It does not start with Windows until you switch "Start when I sign in" on in
# the app's own panel. Settings for testing and forks: CLAWD_REPO, CLAWD_REF, CLAWD_HOME.
$ErrorActionPreference = 'Stop'
$Repo = if ($env:CLAWD_REPO) { $env:CLAWD_REPO } else { 'https://github.com/agarwalsoham993/dummy.git' }
$Ref = if ($env:CLAWD_REF) { $env:CLAWD_REF } else { 'mac' }
$Base = if ($env:CLAWD_HOME) { $env:CLAWD_HOME } else { Join-Path $env:LOCALAPPDATA 'Dom' }
$App = Join-Path $Base 'app'
$El = Join-Path $App 'electron'
$Lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Dom.lnk'

function Fail($msg) { Write-Host "Dom install: $msg" -ForegroundColor Red; throw $msg }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
# a real Python: "python" on a fresh Windows can be the Microsoft Store stub, which prints nothing useful
function Find-Python {
  foreach ($try in @(@{ c = 'python'; a = @() }, @{ c = 'py'; a = @('-3') })) {
    try {
      $exe = & $try.c @($try.a) '-c' "import sys; print(sys.executable if sys.version_info >= (3, 9) else '')" 2>$null
      if ($exe -and (Test-Path $exe)) { return $exe }
    } catch { }
  }
  return $null
}
function Have-Node { try { [int](node -e "console.log(process.versions.node.split('.')[0])") -ge 20 } catch { $false } }

if ($env:CLAWD_UNINSTALL -or $env:CLAWD_PURGE) {
  Remove-Item -Force $Lnk, (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Clawd.lnk') -ErrorAction SilentlyContinue
  # a path with its closing slash, compared literally and without case: C:\Dom\app-backup is not inside C:\Dom\app
  $AppDir = $App.TrimEnd('\') + '\'
  # the "start when I sign in" entry, if it was switched on (only entries that point into this install)
  $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  if (Test-Path $run) { (Get-ItemProperty $run).PSObject.Properties | Where-Object { "$($_.Value)".IndexOf($AppDir, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { Remove-ItemProperty -Path $run -Name $_.Name -ErrorAction SilentlyContinue } }
  # a running Dom keeps its files locked on Windows: stop the copies that run from this install (by path, never by name alone)
  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($AppDir, [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  Remove-Item -Recurse -Force $App, (Join-Path $Base 'icons'), (Join-Path $Base 'staging') -ErrorAction SilentlyContinue
  if (Test-Path $App) { Fail "could not remove ${App}: close Dom and anything using its folder, then run this line again." }
  if ((Test-Path $Base) -and -not (Get-ChildItem $Base -Force)) { Remove-Item -Force $Base }
  $data = @((Join-Path $env:USERPROFILE '.local\share\claude-companion'), (Join-Path $env:USERPROFILE '.cache\claude-companion'), (Join-Path $env:APPDATA 'desktop-companion'))
  if ($env:CLAWD_PURGE) {
    foreach ($d in $data) { if (Test-Path $d) { Write-Host "Deleting $d"; Remove-Item -Recurse -Force $d -ErrorAction SilentlyContinue } }
    $left = @($data | Where-Object { Test-Path $_ })
    if ($left.Count -gt 0) { Fail ('could not delete: ' + ($left -join ', ') + '. Close Dom and run this line again.') }
    Write-Host 'Dom and its data are removed. Your notes folder was not touched.'
  } else {
    Write-Host ('Dom is removed. Your chats, settings and keys are kept in: ' + ($data -join ', '))
    Write-Host 'To delete those too:  $env:CLAWD_PURGE = 1; irm <the same address> | iex'
  }
  return
}

# ---- what must already be there: git, Node 20+, Python 3.9+ (winget adds them when missing) ----
$need = @()
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { $need += @{ id = 'Git.Git'; name = 'git' } }
if (-not (Have-Node)) { $need += @{ id = 'OpenJS.NodeJS.LTS'; name = 'Node.js' } }
if (-not (Find-Python)) { $need += @{ id = 'Python.Python.3.12'; name = 'Python' } }
if ($need.Count -gt 0) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Fail ('Please install ' + (($need | ForEach-Object { $_.name }) -join ', ') + ' first (Node must be version 20 or newer), then run this line again.') }
  foreach ($n in $need) {
    Write-Host "Adding $($n.name) with winget…"
    winget install -e --id $n.id --silent --accept-package-agreements --accept-source-agreements | Out-Null
  }
  Refresh-Path
}
$Python = Find-Python
if (-not $Python) { Fail 'Python 3.9 or newer was not found. Close this window, open a new PowerShell and run the line again.' }
if (-not (Get-Command git -ErrorAction SilentlyContinue) -or -not (Have-Node)) { Fail 'git or Node.js is not ready yet. Close this window, open a new PowerShell and run the line again.' }

# ---- code and packages ----
New-Item -ItemType Directory -Force $Base | Out-Null
# the new version is built beside the installed one and swapped in at the end: a failed update leaves the working Dom alone
$Staging = Join-Path $Base 'staging'; $New = Join-Path $Staging 'app'; $Old = Join-Path $Staging 'old-app'; $NewEl = Join-Path $New 'electron'
if (-not (Test-Path $App) -and (Test-Path $Old)) { Move-Item $Old $App }  # the last install was cut off during the swap
if (Test-Path $Staging) { Remove-Item -Recurse -Force $Staging }
New-Item -ItemType Directory -Force $New | Out-Null
Write-Host 'Getting Dom…'
git -C $New init --quiet
git -C $New fetch --quiet --depth 1 $Repo $Ref
if ($LASTEXITCODE -ne 0) { Fail "could not get $Ref from $Repo. Check the internet connection and run the same line again." }
git -C $New checkout --quiet FETCH_HEAD
if ($LASTEXITCODE -ne 0) { Fail 'could not unpack the code.' }
Write-Host 'Installing packages (a few minutes the first time)…'
Push-Location $NewEl
try {
  npm.cmd ci --ignore-scripts --no-audit --no-fund --prefer-offline --loglevel=error   # scripts off: the terminal feature's native module is not needed here
  if ($LASTEXITCODE -ne 0) { Fail 'npm could not install the packages.' }
  node node_modules/electron/install.js                                            # Electron itself needs its one download step
  if ($LASTEXITCODE -ne 0) { Fail 'Electron could not be downloaded. Check your connection and run the line again.' }
  npm.cmd run --silent build
  if ($LASTEXITCODE -ne 0) { Fail 'the build failed.' }
  node scripts/slim.mjs $NewEl                                                     # only what Dom itself uses stays
  if ($LASTEXITCODE -ne 0) { Fail 'the build is not complete.' }
} finally { Pop-Location }
[IO.File]::WriteAllText((Join-Path $NewEl '.python'), $Python, (New-Object Text.UTF8Encoding $false))  # UTF-8 without a BOM: the app reads it as UTF-8
# everything worked: stop the Dom that is running from here (Windows keeps its files locked) and swap the new one in
if (Test-Path $App) {
  $Inside = $App.TrimEnd('\') + '\'
  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Inside, [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  try { Move-Item $App $Old } catch { Fail 'the old version is still in use. Quit Dom, close anything using its folder and run this line again.' }
}
try { Move-Item $New $App } catch { if (Test-Path $Old) { Move-Item $Old $App }; Fail 'could not put the new version in place; the old one is back.' }
Remove-Item -Recurse -Force $Staging -ErrorAction SilentlyContinue

# ---- Dom as an app: an icon and a Start menu entry ----
$ElectronExe = Join-Path $El 'node_modules\electron\dist\electron.exe'
$Icons = Join-Path $Base 'icons'
Start-Process -Wait -WindowStyle Hidden $ElectronExe -ArgumentList @("`"$(Join-Path $El 'scripts\make-icons.mjs')`"", "`"$(Join-Path $El 'mascot\dom-icon.png')`"", "`"$Icons`"") -ErrorAction SilentlyContinue
Remove-Item -Force (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Clawd.lnk') -ErrorAction SilentlyContinue  # the name before it was Dom
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($Lnk)
$link.TargetPath = $ElectronExe
$link.Arguments = "`"$(Join-Path $El 'dist\companion.js')`""
$link.WorkingDirectory = $El
$link.Description = 'Your desktop companion'
if (Test-Path (Join-Path $Icons 'clawd.ico')) { $link.IconLocation = Join-Path $Icons 'clawd.ico' }
$link.Save()
Write-Host ''
Write-Host 'Dom is installed. Opening it now; its icon is next to the clock (click the ^ if it is hidden). Find it later in the Start menu.'
Start-Process $Lnk
