function Read-TrackedProcess([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  try {
    $metadata = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    if ($metadata.schemaVersion -ne 1 -or -not $metadata.pid -or -not $metadata.executablePath -or -not $metadata.startTimeUtcTicks) {
      return $null
    }
    return $metadata
  } catch {
    return $null
  }
}

function Write-TrackedProcess([System.Diagnostics.Process]$Process, [string]$Kind, [string]$PidPath) {
  $Process.Refresh()
  $metadata = [ordered]@{
    schemaVersion = 1
    pid = $Process.Id
    kind = $Kind
    executablePath = $Process.Path
    startTimeUtcTicks = $Process.StartTime.ToUniversalTime().Ticks.ToString()
  }
  $metadata | ConvertTo-Json -Compress | Set-Content -LiteralPath $PidPath -Encoding utf8
}

function Test-TrackedProcessIdentity($Metadata, [System.Diagnostics.Process]$Process) {
  try {
    $Process.Refresh()
    if ($Process.Id -ne [int]$Metadata.pid) { return $false }
    if (-not [string]::Equals($Process.Path, [string]$Metadata.executablePath, [System.StringComparison]::OrdinalIgnoreCase)) {
      return $false
    }
    if ($Process.StartTime.ToUniversalTime().Ticks.ToString() -ne [string]$Metadata.startTimeUtcTicks) {
      return $false
    }
    return $true
  } catch {
    return $false
  }
}

function Test-TrackedMailPortOwnership($Metadata, [System.Diagnostics.Process]$Process) {
  if (-not (Test-TrackedProcessIdentity $Metadata $Process)) { return $false }
  try {
    foreach ($port in @(1025, 8025)) {
      $owner = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalAddress -eq "127.0.0.1" } |
        Select-Object -First 1 -ExpandProperty OwningProcess
      if ($owner -ne $Process.Id) { return $false }
    }
    return $true
  } catch {
    return $false
  }
}

function Stop-TrackedProcess([string]$PidPath) {
  $metadata = Read-TrackedProcess $PidPath
  if ($null -eq $metadata) {
    Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
    return
  }
  $process = Get-Process -Id ([int]$metadata.pid) -ErrorAction SilentlyContinue
  if ($process -and (Test-TrackedProcessIdentity $metadata $process)) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    Wait-Process -Id $process.Id -Timeout 5 -ErrorAction SilentlyContinue
    if (Get-Process -Id $process.Id -ErrorAction SilentlyContinue) {
      Write-Warning "Tracked PID $($metadata.pid) did not stop; retaining ownership metadata"
      return
    }
  } elseif ($process) {
    Write-Warning "Refusing to stop PID $($metadata.pid): tracked process identity no longer matches"
  }
  Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
}
