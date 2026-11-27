# 在 Windows 上装成登录时自动启动的计划任务，并通过 Tailscale Serve 暴露 hub。
# Tailscale Serve 使用 tailnet 内部 HTTPS，不需要开放本机端口或公网端口。
# 用法： powershell -ExecutionPolicy Bypass -File .\install-service-windows.ps1 [-Uninstall]
param(
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Server = Join-Path $AppDir 'server.cjs'
$TaskName = 'SinanHub'

function Find-Tailscale {
  $cmd = Get-Command tailscale -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  foreach ($p in @(
    "$env:ProgramFiles\Tailscale\tailscale.exe",
    "${env:ProgramFiles(x86)}\Tailscale\tailscale.exe"
  )) {
    if (Test-Path $p) { return $p }
  }
  return $null
}

function Find-Node {
  # 1) 安装包自带的 Node（首选：安装/卸载同生命周期）
  $bundled = Join-Path $AppDir 'node.exe'
  if (Test-Path $bundled) { return $bundled }

  # 2) PATH 与常见 npm/nvm/volta/fnm 管理路径
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  foreach ($p in @(
    "$env:ProgramFiles\nodejs\node.exe",
    "${env:ProgramFiles(x86)}\nodejs\node.exe",
    "$env:LOCALAPPDATA\Programs\Nodejs\node.exe",
    "$env:USERPROFILE\AppData\Local\Programs\Nodejs\node.exe",
    "$env:NVM_SYMLINK\node.exe",
    "$env:NVM_HOME\current\node.exe",
    "$env:VOLTA_HOME\bin\node.exe",
    "$env:FNM_HOME\current\node.exe",
    "$env:APPDATA\npm\node.exe"
  )) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  return $null
}

$ErrorLog = Join-Path $AppDir 'install-error.log'
function Write-InstallError($message) {
  try { Add-Content -Path $ErrorLog -Value "$(Get-Date -Format o) $message" } catch { }
  Write-Error $message
}

if ($Uninstall) {
  $ts = Find-Tailscale
  if ($ts) {
    try { & $ts serve reset | Out-Null } catch { }
  }
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host '已移除 SinanHub 计划任务和 Tailscale Serve 映射；数据目录保持不变。'
  exit 0
}

$Node = Find-Node
if (-not $Node) {
  Write-InstallError '找不到 node，需要 Node.js 22 或更新版本：https://nodejs.org/'
  exit 1
}

$Major = & $Node -p "process.versions.node.split('.')[0]"
if ([int]$Major -lt 22) {
  Write-InstallError "需要 Node.js 22 或更新版本（当前 $(& $Node -v)）。"
  exit 1
}

$HubPort = 3000
$EnvFile = Join-Path $AppDir '.env'
if (Test-Path $EnvFile) {
  $PortLine = Get-Content $EnvFile | Where-Object { $_ -match '^\s*PORT\s*=' } | Select-Object -First 1
  if ($PortLine) { $HubPort = [int](($PortLine -split '=', 2)[1].Trim()) }
}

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

# Tailscale Serve：同一 tailnet 内可直接访问，无需开放端口。
$ts = Find-Tailscale
if ($ts) {
  try {
    & $ts serve --bg $HubPort | Out-Null
    Write-Host "已启用 Tailscale Serve：本机 $HubPort -> https://<本机名>.<tailnet>.ts.net"
  } catch {
    Write-Warning "Tailscale Serve 启用失败：$($_.Exception.Message)"
    Write-Host '可在 Tailscale 客户端里手动执行：tailscale serve --bg 3000'
  }
} else {
  Write-Host '未找到 Tailscale 客户端，跳过 Tailscale Serve。请安装 Tailscale 并加入同一 tailnet。'
}

Write-Host '已启动 SinanHub 计划任务。'
Write-Host '停止： Stop-ScheduledTask -TaskName SinanHub'
Write-Host '卸载： powershell -ExecutionPolicy Bypass -File .\install-service-windows.ps1 -Uninstall'
