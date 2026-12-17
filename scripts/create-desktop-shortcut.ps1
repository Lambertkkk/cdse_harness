# Create the "CdSe Research Harness" desktop shortcut (icon: build\icon.ico).
# Target is the Electron binary in node_modules; electron/main.cjs starts the local backend.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\create-desktop-shortcut.ps1
# NOTE: keep this file ASCII-only so Windows PowerShell 5.1 (ANSI default) can parse it.
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $repo "node_modules\electron\dist\electron.exe"
if (-not (Test-Path $electron)) { throw "Electron binary not found: $electron (run npm install in repo root first)" }
$env:ELECTRON_RUN_AS_NODE = $null
$desktop = [Environment]::GetFolderPath("Desktop")
$lnk = Join-Path $desktop "CdSe Research Harness.lnk"
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($lnk)
$s.TargetPath = $electron
$s.Arguments = '"' + $repo + '"'
$s.WorkingDirectory = $repo
$s.IconLocation = Join-Path $repo "build\icon.ico"
$s.Description = "CdSe Research Harness"
$s.Save()
Write-Output "Created: $lnk"
