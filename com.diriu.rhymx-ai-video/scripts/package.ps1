$extensionRoot = Split-Path -Parent $PSScriptRoot
$repositoryRoot = Split-Path -Parent $extensionRoot
$releaseDirectory = Join-Path $repositoryRoot 'release'
$stagingDirectory = Join-Path $env:TEMP ("rhymx-cep-package-" + [guid]::NewGuid().ToString('N'))
$stagedExtension = Join-Path $stagingDirectory 'com.diriu.rhymx-ai-video'
$archivePath = Join-Path $releaseDirectory 'rhymx-premiere-ai-video-cep.zip'

New-Item -ItemType Directory -Path $releaseDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $stagedExtension -Force | Out-Null

$excluded = @('tests', 'scripts', 'package.json')
Get-ChildItem -LiteralPath $extensionRoot -Force | Where-Object { $excluded -notcontains $_.Name } | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination $stagedExtension -Recurse -Force
}

if (Test-Path -LiteralPath $archivePath) {
  Remove-Item -LiteralPath $archivePath -Force
}
Compress-Archive -LiteralPath $stagedExtension -DestinationPath $archivePath -CompressionLevel Optimal
Remove-Item -LiteralPath $stagingDirectory -Recurse -Force

Write-Host "Created $archivePath"
