# Copies settings from Render to Parameter Store. Shows names only, never values.
#
#   1. powershell -ExecutionPolicy Bypass -File deploy\aws\copy-settings.ps1
#   2. while it waits: Render -> the service -> Environment -> Export -> Copy env vars
#
# Without -Live only what a test site needs. -Live copies the rest too: payments and game servers. Use it only
# when the domain moves here and Render is stopped, two sites must not run the same game servers or payments.
param([string]$Stack = 'spincounter', [string]$Region = 'eu-central-1', [string]$File, [switch]$Live)
$ErrorActionPreference = 'Stop'
$test = 'ADMIN_STEAMID', 'ADMIN_TOTP_SECRET', 'FACEIT_API_KEY', 'LEETIFY_API_KEY', 'STEAM_ALLOWLIST', 'SPIN_FIRST_TO'
# the AWS server sets these itself (settings.mjs), or they belong to Render
$never = 'APP_ORIGIN', 'PORT', 'LISTEN_HOST', 'TRUST_PROXY', 'DATABASE_PATH', 'DATABASE_URL', 'DATABASE_CA', 'NODE_VERSION'

$aws = (Get-Command aws -ErrorAction SilentlyContinue).Source
if (-not $aws) { $aws = Join-Path $env:LOCALAPPDATA 'Programs\Amazon\AWSCLIV2\aws.exe' }
if (-not (Test-Path $aws)) { throw 'The AWS CLI is not installed' }

function Read-Settings($text) {
  $found = [ordered]@{}
  foreach ($m in [regex]::Matches($text, '(?m)^\s*(?:export\s+)?"?([A-Z][A-Z0-9_]*)"?[ \t]*[=:\t][ \t]*("(?:[^"\\]|\\.)*"|''[^'']*''|[^\r\n]*)')) {
    $value = $m.Groups[2].Value.Trim()
    if ($value.Length -ge 2 -and $value[0] -eq '"' -and $value[-1] -eq '"') { try { $value = [string](ConvertFrom-Json "[$value]")[0] } catch { $value = $value.Substring(1, $value.Length - 2) } }
    elseif ($value.Length -ge 2 -and $value[0] -eq "'" -and $value[-1] -eq "'") { $value = $value.Substring(1, $value.Length - 2) }
    $found[$m.Groups[1].Value] = $value.Trim()
  }
  return $found
}
# waits for the copy, so that copying this command first does no harm
if (-not $File) { Write-Host 'Now press Export, then Copy env vars, on the Environment page in Render. Waiting for it, up to 3 minutes...' }
$until = (Get-Date).AddMinutes(3)
while ($true) {
  try { $text = if ($File) { [IO.File]::ReadAllText((Resolve-Path $File).Path) } else { [string](Get-Clipboard -Raw) } } catch { $text = '' }
  $found = Read-Settings $text
  if ($found.Contains('ADMIN_STEAMID')) { break }
  if ((Get-Date) -gt $until) { throw "No settings arrived. The last thing copied had $(@($text -split "\n").Count) lines and no ADMIN_STEAMID" }
  Start-Sleep -Milliseconds 700
}

$copy = @($found.Keys | Where-Object { $found[$_] -and $_ -notin $never -and $_ -notlike 'RENDER*' -and ($Live -or $_ -in $test) })
Write-Host "To /$Stack in AWS:  $($copy -join ', ')"
Write-Host "Not copied:  $(@($found.Keys | Where-Object { $_ -notin $copy }) -join ', ')"
if (-not $copy.Count) { return }
if ($Live) { Write-Warning 'This includes payments and game servers. Stop the site on Render before this one starts.' }
if ((Read-Host 'Type yes to copy') -ne 'yes') { return }

# through a file, not the command line, which other programs can read
$request = Join-Path ([IO.Path]::GetTempPath()) "spincounter-setting-$PID.json"
try {
  foreach ($name in $copy) {
    [IO.File]::WriteAllText($request, (ConvertTo-Json @{ Name = "/$Stack/$name"; Value = $found[$name]; Type = 'SecureString'; Overwrite = $true }))
    & $aws ssm put-parameter --region $Region --cli-input-json "file://$request" --query Version --output text | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "$name was not saved" }
    Write-Host "saved $name"
  }
} finally { Remove-Item $request -ErrorAction SilentlyContinue }
if (-not $File) { Set-Clipboard -Value ' '; Write-Host 'The clipboard is cleared. If Windows clipboard history is on, clear it too (Win+V).' }
