param(
  [Parameter(Mandatory = $true)][string]$Path,
  [Parameter(Mandatory = $true)][string]$EntryName,
  [Parameter(Mandatory = $true)][long]$UncompressedBytes
)

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (Test-Path -LiteralPath $Path) {
  Remove-Item -LiteralPath $Path -Force
}

$start = Get-Date
$archive = [System.IO.Compression.ZipFile]::Open(
  $Path,
  [System.IO.Compression.ZipArchiveMode]::Create
)
try {
  $entry = $archive.CreateEntry(
    $EntryName,
    [System.IO.Compression.CompressionLevel]::Optimal
  )
  $stream = $entry.Open()
  try {
    $chunk = New-Object byte[] (1024 * 1024)
    [long]$written = 0
    while ($written -lt $UncompressedBytes) {
      $remaining = $UncompressedBytes - $written
      $length = [int][Math]::Min([long]$chunk.Length, $remaining)
      $stream.Write($chunk, 0, $length)
      $written += $length
    }
  } finally {
    $stream.Dispose()
  }
} finally {
  $archive.Dispose()
}

[ordered]@{
  path = $Path
  archiveBytes = (Get-Item -LiteralPath $Path).Length
  uncompressedBytes = $UncompressedBytes
  elapsedMs = [Math]::Round(((Get-Date) - $start).TotalMilliseconds)
} | ConvertTo-Json
