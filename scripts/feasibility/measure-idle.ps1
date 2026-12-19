param(
  [Parameter(Mandatory = $true)][int]$RootPid,
  [int]$Seconds = 10
)

function Get-DescendantIds {
  param([int]$Root)
  $processes = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
  $ids = New-Object System.Collections.Generic.List[int]
  $queue = New-Object System.Collections.Generic.Queue[int]
  $queue.Enqueue($Root)
  while ($queue.Count -gt 0) {
    $current = $queue.Dequeue()
    $ids.Add($current)
    foreach ($child in $processes | Where-Object { $_.ParentProcessId -eq $current }) {
      $queue.Enqueue([int]$child.ProcessId)
    }
  }
  return $ids.ToArray()
}

function Get-TreeCpuSeconds {
  param([int[]]$Ids)
  $total = 0.0
  foreach ($id in $Ids) {
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($null -ne $process -and $null -ne $process.CPU) {
      $total += $process.CPU
    }
  }
  return $total
}

function Get-TreeWorkingSetMb {
  param([int[]]$Ids)
  $total = 0.0
  foreach ($id in $Ids) {
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($null -ne $process) {
      $total += $process.WorkingSet64
    }
  }
  return [Math]::Round($total / 1MB, 1)
}

$ids = Get-DescendantIds -Root $RootPid
$cpuBefore = Get-TreeCpuSeconds -Ids $ids
Start-Sleep -Seconds $Seconds
$cpuAfter = Get-TreeCpuSeconds -Ids $ids
$cpuDelta = [Math]::Round($cpuAfter - $cpuBefore, 4)
$workingSetMb = Get-TreeWorkingSetMb -Ids $ids
$established = @(Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue |
  Where-Object { $ids -contains [int]$_.OwningProcess })

[ordered]@{
  rootPid = $RootPid
  processCount = $ids.Count
  sampleSeconds = $Seconds
  cpuSecondsDelta = $cpuDelta
  cpuPercentOfOneCore = [Math]::Round(($cpuDelta / $Seconds) * 100, 3)
  workingSetMb = $workingSetMb
  establishedNetworkConnections = $established.Count
  establishedEndpoints = @($established | ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort)" })
} | ConvertTo-Json -Depth 4
