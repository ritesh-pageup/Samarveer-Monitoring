# Builds the deployable agent folder: three self-contained single-file exes (no .NET install needed on PCs).
#   powershell -ExecutionPolicy Bypass -File agent\publish.ps1
# Copy dist\agent\ to the PC (or a share) and run Samarveer.Monitoring.Setup.exe as Administrator.
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot '..\dist\agent'
Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
foreach ($p in 'Agent.Service', 'Agent.Helper', 'Agent.Setup') {
  dotnet publish (Join-Path $PSScriptRoot "$p\$p.csproj") -c Release -o $out `
    --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:DebugType=none -nologo
  if ($LASTEXITCODE) { throw "publish $p failed" }
}
Get-ChildItem $out | Format-Table Name, Length
# Phase 7: sign both exes (signtool) and wrap in an MSI.
