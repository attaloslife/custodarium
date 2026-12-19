param(
  [Parameter(Mandatory = $true)][string]$Path,
  [Parameter(Mandatory = $true)][string]$EntryName,
  [Parameter(Mandatory = $true)][long]$ExpectedLength,
  [switch]$DeepRead
)

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$validatorSource = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;

public class Zip64ValidationResult {
    public string Implementation = "dotnet System.IO.Compression.ZipArchive";
    public string Path;
    public long ArchiveBytes;
    public bool EntryFound;
    public string EntryName;
    public long EntryLength;
    public long EntryCompressedLength;
    public bool DeepRead;
    public long BytesRead;
    public bool AllZero;
    public string Error;
}

public static class Zip64Validator {
    public static Zip64ValidationResult Validate(string path, string entryName, bool deepRead) {
        var result = new Zip64ValidationResult();
        result.Path = path;
        result.ArchiveBytes = new FileInfo(path).Length;
        try {
            using (var archive = ZipFile.OpenRead(path)) {
                var entry = archive.GetEntry(entryName);
                if (entry == null) {
                    result.Error = "Entry not found";
                    return result;
                }
                result.EntryFound = true;
                result.EntryName = entry.FullName;
                result.EntryLength = entry.Length;
                result.EntryCompressedLength = entry.CompressedLength;
                if (!deepRead) return result;

                using (var stream = entry.Open()) {
                    var buffer = new byte[1024 * 1024];
                    long total = 0;
                    bool allZero = true;
                    int read;
                    while ((read = stream.Read(buffer, 0, buffer.Length)) > 0) {
                        total += read;
                        if (allZero) {
                            for (int i = 0; i < read; i++) {
                                if (buffer[i] != 0) {
                                    allZero = false;
                                    break;
                                }
                            }
                        }
                    }
                    result.DeepRead = true;
                    result.BytesRead = total;
                    result.AllZero = allZero;
                }
            }
        } catch (Exception exception) {
            result.Error = exception.GetType().Name + ": " + exception.Message;
        }
        return result;
    }
}
'@

if (-not ('Zip64Validator' -as [type])) {
  $references = @(
    [System.IO.Compression.ZipFile].Assembly.Location,
    [System.IO.Compression.ZipArchive].Assembly.Location
  )
  Add-Type -TypeDefinition $validatorSource -ReferencedAssemblies $references
}

$result = [Zip64Validator]::Validate($Path, $EntryName, [bool]$DeepRead)
$json = [ordered]@{
  implementation = $result.Implementation
  path = $result.Path
  archiveBytes = $result.ArchiveBytes
  entryFound = $result.EntryFound
  entryName = $result.EntryName
  entryLength = $result.EntryLength
  entryCompressedLength = $result.EntryCompressedLength
  deepRead = $result.DeepRead
  bytesRead = $result.BytesRead
  allZero = $result.AllZero
  error = $result.Error
}

if ($null -eq $result.Error -and $result.EntryFound) {
  if ($result.EntryLength -ne $ExpectedLength) {
    $json.error = "Entry length mismatch: expected $ExpectedLength, found $($result.EntryLength)"
  } elseif ($result.DeepRead -and $result.BytesRead -ne $ExpectedLength) {
    $json.error = "Decompressed byte count mismatch: expected $ExpectedLength, read $($result.BytesRead)"
  }
} elseif ($null -eq $result.Error) {
  $json.error = "Entry not found"
}

$json | ConvertTo-Json -Depth 5
if ($null -ne $json.error) {
  exit 1
}
