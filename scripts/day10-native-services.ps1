param(
  [ValidateSet("Start", "Stop", "StopMailCapture", "Status")]
  [string]$Action = "Start"
)

$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$workRoot = Split-Path $repoRoot -Parent
$toolRoot = if ($env:DAY10_TOOLCHAIN_ROOT) {
  [IO.Path]::GetFullPath($env:DAY10_TOOLCHAIN_ROOT)
} else {
  Join-Path $workRoot "sunaar-day10-toolchains"
}
$runtimeRoot = if ($env:DAY10_RUNTIME_ROOT) {
  [IO.Path]::GetFullPath($env:DAY10_RUNTIME_ROOT)
} else {
  Join-Path $workRoot "sunaar-day10-runtime"
}
$mysqlRoot = Join-Path $toolRoot "mysql-8.4.9-winx64"
$mysqlData = Join-Path $runtimeRoot "mysql-data"
$mysqlLog = Join-Path $runtimeRoot "mysql-error.log"
$mysqlPid = Join-Path $runtimeRoot "mysql.pid"
$mailpitRoot = Join-Path $toolRoot "mailpit-v1.30.6-windows-amd64"
$mailpitPid = Join-Path $runtimeRoot "mailpit.pid"
$mailpitDatabase = Join-Path $runtimeRoot "mailpit.db"
$mailpitLog = Join-Path $runtimeRoot "mailpit.log"
$mailpitMode = Join-Path $runtimeRoot "mailpit.mode"
$mailpitShutdownToken = Join-Path $runtimeRoot "mailpit.shutdown-token"
$mailCapture = Join-Path $repoRoot "scripts\day10-mail-capture.mjs"
$mailCaptureDatabase = Join-Path $runtimeRoot "mail-capture.json"
$mailCaptureLog = Join-Path $runtimeRoot "mail-capture.log"
$processGuard = Join-Path $PSScriptRoot "day10-native-process-guard.ps1"
. $processGuard

$mysqld = Join-Path $mysqlRoot "bin\mysqld.exe"
$mysql = Join-Path $mysqlRoot "bin\mysql.exe"
$mysqlAdmin = Join-Path $mysqlRoot "bin\mysqladmin.exe"
$mailpit = Join-Path $mailpitRoot "mailpit.exe"
$pinnedNode = Join-Path $toolRoot "node-v22.23.1-win-x64\node.exe"
$node = if ($env:DAY10_NODE_EXECUTABLE) {
  $env:DAY10_NODE_EXECUTABLE
} elseif (Test-Path -LiteralPath $pinnedNode) {
  $pinnedNode
} else {
  (Get-Command node.exe -ErrorAction SilentlyContinue).Source
}

function Read-Mail-CaptureMode {
  if (-not (Test-Path -LiteralPath $mailpitMode)) { return "external-or-unknown" }
  $metadata = Read-TrackedProcess $mailpitPid
  $process = if ($metadata) { Get-Process -Id ([int]$metadata.pid) -ErrorAction SilentlyContinue } else { $null }
  $identityVerified = $process -and (Test-TrackedProcessIdentity $metadata $process)
  $portsVerified = $identityVerified -and (
    [string]$metadata.kind -ne "node-mailpit-api-compatible" -or
    (Test-TrackedMailPortOwnership $metadata $process)
  )
  if (-not $portsVerified) {
    return "stale-or-unverified-metadata"
  }
  return (Get-Content -LiteralPath $mailpitMode -Raw).Trim()
}

function Test-TcpPort([int]$Port) {
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $task = $client.ConnectAsync("127.0.0.1", $Port)
    return $task.Wait(250) -and $client.Connected
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Wait-TcpPort([int]$Port, [int]$Seconds) {
  $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
  while ([DateTime]::UtcNow -lt $deadline) {
    if (Test-TcpPort $Port) { return }
    Start-Sleep -Milliseconds 250
  }
  throw "Timed out waiting for 127.0.0.1:$Port"
}

function Stop-MailCapture {
  $metadata = Read-TrackedProcess $mailpitPid
  $process = if ($metadata) { Get-Process -Id ([int]$metadata.pid) -ErrorAction SilentlyContinue } else { $null }
  $owned = $process -and
    (Test-TrackedProcessIdentity $metadata $process) -and
    ([string]$metadata.kind -ne "node-mailpit-api-compatible" -or (Test-TrackedMailPortOwnership $metadata $process))
  if ($owned -and [string]$metadata.kind -eq "node-mailpit-api-compatible" -and (Test-Path -LiteralPath $mailpitShutdownToken)) {
    try {
      $token = (Get-Content -LiteralPath $mailpitShutdownToken -Raw).Trim()
      Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8025/api/v1/shutdown" -Headers @{
        "x-day10-shutdown-token" = $token
      } -TimeoutSec 3 | Out-Null
      $deadline = [DateTime]::UtcNow.AddSeconds(5)
      while ([DateTime]::UtcNow -lt $deadline -and (Get-Process -Id $process.Id -ErrorAction SilentlyContinue)) {
        Start-Sleep -Milliseconds 100
      }
    } catch {
      Write-Warning "Graceful local mail-capture shutdown failed; verified-process fallback will be used: $($_.Exception.Message)"
    }
  }
  Stop-TrackedProcess $mailpitPid
  Remove-Item -LiteralPath $mailpitShutdownToken -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $mailpitMode -Force -ErrorAction SilentlyContinue
}

if ($Action -eq "Status") {
  [pscustomobject]@{
    MySQL = Test-TcpPort 3307
    MailpitSMTP = Test-TcpPort 1025
    MailpitHTTP = Test-TcpPort 8025
    MailCaptureProvider = Read-Mail-CaptureMode
    RuntimeRoot = $runtimeRoot
  }
  exit 0
}

if ($Action -eq "Stop") {
  if (Test-TcpPort 3307) {
    & $mysqlAdmin --protocol=tcp --host=127.0.0.1 --port=3307 --user=root shutdown 2>$null
  }
  Stop-MailCapture
  Remove-Item -LiteralPath $mysqlPid -Force -ErrorAction SilentlyContinue
  [pscustomobject]@{ MySQL = Test-TcpPort 3307; MailpitHTTP = Test-TcpPort 8025 }
  exit 0
}

if ($Action -eq "StopMailCapture") {
  Stop-MailCapture
  [pscustomobject]@{
    MySQL = Test-TcpPort 3307
    MailpitSMTP = Test-TcpPort 1025
    MailpitHTTP = Test-TcpPort 8025
  }
  exit 0
}

foreach ($required in @($mysqld, $mysql, $mysqlAdmin, $mailCapture)) {
  if (-not (Test-Path -LiteralPath $required)) {
    throw "Missing Day 10 native dependency: $required"
  }
}
if (-not $node -or -not (Test-Path -LiteralPath $node)) {
  throw "A trusted Node executable is required for the policy-safe local mail-capture fallback"
}
$nodeVersion = (& $node --version).Trim()
if ($nodeVersion -notmatch "^v22\.") {
  throw "Node 22 LTS is required for the local mail-capture fallback; received $nodeVersion"
}

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
if (-not (Test-Path -LiteralPath (Join-Path $mysqlData "mysql"))) {
  New-Item -ItemType Directory -Force -Path $mysqlData | Out-Null
  & $mysqld --no-defaults --initialize-insecure "--basedir=$mysqlRoot" "--datadir=$mysqlData"
  if ($LASTEXITCODE -ne 0) { throw "MySQL initialization failed with exit code $LASTEXITCODE" }
}

if (-not (Test-TcpPort 3307)) {
  $mysqlProcess = Start-Process -FilePath $mysqld -ArgumentList @(
    "--no-defaults",
    "--basedir=$mysqlRoot",
    "--datadir=$mysqlData",
    "--port=3307",
    "--bind-address=127.0.0.1",
    "--mysqlx=0",
    "--character-set-server=utf8mb4",
    "--collation-server=utf8mb4_0900_ai_ci",
    "--log-error=$mysqlLog",
    "--pid-file=$mysqlPid"
  ) -WindowStyle Hidden -PassThru
  Wait-TcpPort 3307 45
}

$bootstrapSql = @"
CREATE DATABASE IF NOT EXISTS sunaar CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE IF NOT EXISTS sunaar_restore CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'sunaar'@'127.0.0.1' IDENTIFIED BY 'sunaar_local_only';
CREATE USER IF NOT EXISTS 'sunaar'@'localhost' IDENTIFIED BY 'sunaar_local_only';
GRANT ALL PRIVILEGES ON sunaar.* TO 'sunaar'@'127.0.0.1';
GRANT ALL PRIVILEGES ON sunaar_restore.* TO 'sunaar'@'127.0.0.1';
GRANT ALL PRIVILEGES ON sunaar.* TO 'sunaar'@'localhost';
GRANT ALL PRIVILEGES ON sunaar_restore.* TO 'sunaar'@'localhost';
FLUSH PRIVILEGES;
"@
& $mysql --protocol=tcp --host=127.0.0.1 --port=3307 --user=root "--execute=$bootstrapSql"
if ($LASTEXITCODE -ne 0) { throw "MySQL bootstrap failed with exit code $LASTEXITCODE" }

$mailpitHttpReady = Test-TcpPort 8025
$mailpitSmtpReady = Test-TcpPort 1025
if ($mailpitHttpReady -xor $mailpitSmtpReady) {
  throw "Local mail capture is only partially available; ports 8025 and 1025 must be owned by one healthy service"
}

if (-not $mailpitHttpReady) {
  $nativeFailure = $null
  if (Test-Path -LiteralPath $mailpit) {
    $mailpitProcess = $null
    try {
      $mailpitProcess = Start-Process -FilePath $mailpit -ArgumentList @(
        "--database", "`"$mailpitDatabase`"",
        "--listen", "127.0.0.1:8025",
        "--smtp", "127.0.0.1:1025",
        "--max", "500",
        "--max-age", "7d",
        "--disable-version-check",
        "--log-file", "`"$mailpitLog`""
      ) -WindowStyle Hidden -PassThru
      Write-TrackedProcess $mailpitProcess "native-mailpit-v1.30.6" $mailpitPid
      Wait-TcpPort 8025 20
      Wait-TcpPort 1025 20
      Set-Content -LiteralPath $mailpitMode -Value "native-mailpit-v1.30.6" -Encoding ascii
    } catch {
      $nativeFailure = $_.Exception.Message
      if ($mailpitProcess) {
        Stop-Process -Id $mailpitProcess.Id -Force -ErrorAction SilentlyContinue
      }
      Remove-Item -LiteralPath $mailpitPid -Force -ErrorAction SilentlyContinue
    }
  } else {
    $nativeFailure = "Native Mailpit executable is unavailable"
  }

  if (-not (Test-TcpPort 8025) -or -not (Test-TcpPort 1025)) {
    if ($nativeFailure) {
      Write-Warning "Native Mailpit could not start ($nativeFailure). Starting the disclosed Node Mailpit-API-compatible local fallback."
    }
    $shutdownToken = [Guid]::NewGuid().ToString("N")
    $nodeProcess = $null
    try {
      $nodeProcess = Start-Process -FilePath $node -ArgumentList @(
        "`"$mailCapture`"",
        "--host", "127.0.0.1",
        "--http-port", "8025",
        "--smtp-port", "1025",
        "--max-messages", "500",
        "--database", "`"$mailCaptureDatabase`"",
        "--log-file", "`"$mailCaptureLog`"",
        "--shutdown-token", $shutdownToken
      ) -WindowStyle Hidden -PassThru
      Write-TrackedProcess $nodeProcess "node-mailpit-api-compatible" $mailpitPid
      Set-Content -LiteralPath $mailpitShutdownToken -Value $shutdownToken -Encoding ascii
      Wait-TcpPort 8025 20
      Wait-TcpPort 1025 20
    } catch {
      if ($nodeProcess) {
        Stop-Process -Id $nodeProcess.Id -Force -ErrorAction SilentlyContinue
      }
      Remove-Item -LiteralPath $mailpitPid -Force -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath $mailpitShutdownToken -Force -ErrorAction SilentlyContinue
      throw
    }
    Set-Content -LiteralPath $mailpitMode -Value "node-mailpit-api-compatible" -Encoding ascii
  }
}

[pscustomobject]@{
  MySQL = Test-TcpPort 3307
  MailpitSMTP = Test-TcpPort 1025
  MailpitHTTP = Test-TcpPort 8025
  MailCaptureProvider = Read-Mail-CaptureMode
  DatabaseUrl = "mysql://sunaar:***@127.0.0.1:3307/sunaar"
  RuntimeRoot = $runtimeRoot
}
