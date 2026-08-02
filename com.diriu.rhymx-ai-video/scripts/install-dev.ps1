param(
  [switch]$SkipDebugMode
)

$extensionSource = Split-Path -Parent $PSScriptRoot
$cepExtensions = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$extensionTarget = Join-Path $cepExtensions 'com.diriu.rhymx-ai-video'

if (-not (Test-Path -LiteralPath (Join-Path $extensionSource 'CSXS\manifest.xml'))) {
  throw "Rhymx manifest not found at $extensionSource"
}

New-Item -ItemType Directory -Path $cepExtensions -Force | Out-Null
if (Test-Path -LiteralPath $extensionTarget) {
  Remove-Item -LiteralPath $extensionTarget -Recurse -Force
}
Copy-Item -LiteralPath $extensionSource -Destination $extensionTarget -Recurse -Force

if (-not $SkipDebugMode) {
  foreach ($version in 10, 11, 12, 13) {
    $registryPath = "HKCU:\Software\Adobe\CSXS.$version"
    New-Item -Path $registryPath -Force | Out-Null
    New-ItemProperty -Path $registryPath -Name PlayerDebugMode -PropertyType String -Value '1' -Force | Out-Null
  }
}

Write-Host "Installed Rhymx CEP extension to: $extensionTarget"
Write-Host 'Restart Premiere Pro, then open Window > Extensions (Legacy) > Rhymx AI Video.'
