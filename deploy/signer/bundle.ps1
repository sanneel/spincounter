# Makes signer-bundle.tgz in the project folder: only what the signer server needs
# (crypto/, package.json, package-lock.json, deploy/signer/). No keys, no settings:
# those are made on the server and never leave it.
#
#   powershell -ExecutionPolicy Bypass -File deploy\signer\bundle.ps1
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$out = Join-Path $root 'signer-bundle.tgz'
foreach ($p in 'crypto\signer.mjs', 'package.json', 'package-lock.json', 'deploy\signer\setup.sh') {
  if (-not (Test-Path (Join-Path $root $p))) { throw "missing $p" }
}
# Scripts for Linux must have Unix line endings.
foreach ($p in 'deploy\signer\setup.sh', 'deploy\signer\signer.env.example') {
  if ((Get-Content -Raw (Join-Path $root $p)).Contains("`r")) { throw "$p has Windows line endings; run: git checkout -- $p" }
}
Push-Location $root
try {
  & tar.exe -czf $out --exclude '*.test.mjs' crypto package.json package-lock.json deploy/signer
  if ($LASTEXITCODE -ne 0) { throw "tar failed ($LASTEXITCODE)" }
} finally { Pop-Location }
$size = [math]::Round((Get-Item $out).Length / 1KB)
Write-Host "Made $out ($size KB)."
Write-Host "Upload it with setup.sh to the signer server:"
Write-Host "  scp `"$out`" `"$root\deploy\signer\setup.sh`" root@SERVER_IP:"
