param(
  [Parameter(Mandatory = $true)][int]$RootPid,
  [int]$Seconds = 10,
  [string]$ProfileDir = ''
)

function Get-TreeIds {
  param([int]$Root, [string]$ProfileDir)
  $processes = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CommandLine)
  $ids = New-Object System.Collections.Generic.List[int]
  $queue = New-Object System.Collections.Generic.Queue[int]
  $queue.Enqueue($Root)
  while ($queue.Count -gt 0) {
    $current = $queue.Dequeue()
    if (-not $ids.Contains($current)) {
      $ids.Add($current)
    }
    foreach ($child in $processes | Where-Object { [int]$_.ParentProcessId -eq $current }) {
      $queue.Enqueue([int]$child.ProcessId)
    }
  }
  if ($ProfileDir) {
    foreach ($process in $processes) {
      $commandLine = [string]$process.CommandLine
      if ($commandLine.IndexOf($ProfileDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
        $processId = [int]$process.ProcessId
        if (-not $ids.Contains($processId)) {
          $ids.Add($processId)
        }
      }
    }
  }
  return @($ids | Sort-Object -Unique)
}

function Get-CpuMap {
  param([int[]]$Ids)
  $map = @{}
  foreach ($id in $Ids) {
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($null -ne $process -and $null -ne $process.CPU) {
      $map[$id] = $process.CPU
    }
  }
  return $map
}

function Get-TreeMemoryMb {
  param([int[]]$Ids, [string]$Property)
  $total = 0.0
  foreach ($id in $Ids) {
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($null -ne $process -and $null -ne $process.$Property) {
      $total += $process.$Property
    }
  }
  return [Math]::Round($total / 1MB, 1)
}

function Get-ProcessType {
  param($Process)
  $commandLine = [string]$Process.CommandLine
  if ($commandLine -match '--type=([a-z0-9-]+)') {
    return $Matches[1]
  }
  return 'browser'
}

$ids = @(Get-TreeIds -Root $RootPid -ProfileDir $ProfileDir)
$cpuBefore = Get-CpuMap -Ids $ids
Start-Sleep -Seconds $Seconds
$idsAfter = @(Get-TreeIds -Root $RootPid -ProfileDir $ProfileDir)
$cpuAfter = Get-CpuMap -Ids $idsAfter
$cpuDeltaTotal = 0.0
foreach ($id in $idsAfter) {
  if ($cpuBefore.ContainsKey($id) -and $cpuAfter.ContainsKey($id)) {
    $cpuDeltaTotal += $cpuAfter[$id] - $cpuBefore[$id]
  }
}
$cpuDelta = [Math]::Round($cpuDeltaTotal, 4)
$ids = $idsAfter
$workingSetMb = Get-TreeMemoryMb -Ids $ids -Property 'WorkingSet64'
$privateMemoryMb = Get-TreeMemoryMb -Ids $ids -Property 'PrivateMemorySize64'
$cimProcesses = @(Get-CimInstance Win32_Process)
$processDetails = @(foreach ($id in $ids) {
  $cim = $cimProcesses | Where-Object { [int]$_.ProcessId -eq $id } | Select-Object -First 1
  $process = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($null -ne $process) {
    [pscustomobject][ordered]@{
      pid = $id
      type = if ($null -ne $cim) { Get-ProcessType -Process $cim } else { 'unknown' }
      workingSetMb = [Math]::Round($process.WorkingSet64 / 1MB, 1)
      privateMemoryMb = [Math]::Round($process.PrivateMemorySize64 / 1MB, 1)
    }
  }
})
$typeSummary = @($processDetails | Group-Object type | ForEach-Object {
  [pscustomobject][ordered]@{
    type = $_.Name
    count = $_.Count
    workingSetMb = [Math]::Round(($_.Group | Measure-Object -Property workingSetMb -Sum).Sum, 1)
    privateMemoryMb = [Math]::Round(($_.Group | Measure-Object -Property privateMemoryMb -Sum).Sum, 1)
  }
})
$established = @(Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue |
  Where-Object { $ids -contains [int]$_.OwningProcess })
$connections = @(foreach ($connection in $established) {
  $owner = $processDetails | Where-Object { $_.pid -eq [int]$connection.OwningProcess } | Select-Object -First 1
  [pscustomobject][ordered]@{
    endpoint = "$($connection.RemoteAddress):$($connection.RemotePort)"
    pid = [int]$connection.OwningProcess
    processType = if ($null -ne $owner) { $owner.type } else { 'unknown' }
  }
})

[pscustomobject][ordered]@{
  rootPid = $RootPid
  profileDir = $ProfileDir
  processCount = $ids.Count
  processTypes = $typeSummary
  processes = $processDetails
  sampleSeconds = $Seconds
  cpuSecondsDelta = $cpuDelta
  cpuPercentOfOneCore = [Math]::Round(($cpuDelta / $Seconds) * 100, 3)
  workingSetMb = $workingSetMb
  privateMemoryMb = $privateMemoryMb
  establishedNetworkConnections = $established.Count
  establishedEndpoints = @($established | ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort)" })
  connections = $connections
} | ConvertTo-Json -Depth 5
