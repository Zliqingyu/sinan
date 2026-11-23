# 在 Windows 上装成登录时自动启动的计划任务（不需要管理员）。
# 用法： powershell -ExecutionPolicy Bypass -File .\install-service-windows.ps1 [-Uninstall]
param(
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Server = Join-Path $AppDir 'server.cjs'
$TaskName = 'SinanHub'

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host '已移除 SinanHub 计划任务；数据目录保持不变。'
  exit 0
}

$Node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $Node) {
  Write-Error '找不到 node，需要 Node.js 22 或更新版本：https://nodejs.org/'
  exit 1
}

$Major = & $Node -p "process.versions.node.split('.')[0]"
if ([int]$Major -lt 22) {
  Write-Error "需要 Node.js 22 或更新版本（当前 $(& $Node -v)）。"
  exit 1
}

# 端口、数据目录等写在包目录的 .env 里（参考 .env.example）。
$Action = New-ScheduledTaskAction -Execute $Node -Argument "`"$Server`"" -WorkingDirectory $AppDir
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet `
  -Hidden `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings `
  -Description 'Sinan hub' -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host '已启动 SinanHub 计划任务。'
Write-Host '停止： Stop-ScheduledTask -TaskName SinanHub'
Write-Host '卸载： powershell -ExecutionPolicy Bypass -File .\install-service-windows.ps1 -Uninstall'
