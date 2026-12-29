# Puts the last commit of this folder live on AWS. Uncommitted changes are not sent.
#
#   powershell -ExecutionPolicy Bypass -File deploy\aws\deploy.ps1
param([string]$Stack = 'spincounter', [string]$Region = 'eu-central-1')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
function Invoke-Aws { $out = & aws @args --region $Region --output text; if ($LASTEXITCODE -ne 0) { throw "aws $($args[0]) $($args[1]) failed" }; return $out }
function Get-StackOutput($name) { Invoke-Aws cloudformation describe-stacks --stack-name $Stack --query "Stacks[0].Outputs[?OutputKey=='$name'].OutputValue" }

$bucket = Get-StackOutput 'ReleaseBucket'; $server = Get-StackOutput 'ServerId'
$release = & git -C $root rev-parse --short=12 HEAD
if ($LASTEXITCODE -ne 0) { throw 'not a git repository' }
Write-Host ("Going live: " + (& git -C $root log -1 --format='%h %s'))
if (& git -C $root status --porcelain) { Write-Warning 'This folder has uncommitted changes. They will NOT go live.' }
Write-Host 'The update restarts the site: matches that are running end and their entries are refunded.'
Write-Host 'First press "Pause new matches" in the back office and wait until no match is running.'
if ((Read-Host 'Type yes to go live now') -ne 'yes') { return }

$file = Join-Path ([IO.Path]::GetTempPath()) "spincounter-$release.tgz"
$mark = "$file.live"
try {
  # autocrlf off: the server's scripts need Unix line endings
  & git -C $root -c core.autocrlf=false archive --format=tgz -o $file HEAD
  if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
  Invoke-Aws s3 cp $file "s3://$bucket/releases/$release.tgz" --only-show-errors
  $id = Invoke-Aws ssm send-command --instance-ids $server --document-name AWS-RunShellScript --parameters "commands=/usr/local/bin/spincounter-update $release" --query Command.CommandId
  Write-Host 'Installing on the server, this takes a minute or two...'
  do {
    Start-Sleep -Seconds 5
    $status = Invoke-Aws ssm list-command-invocations --command-id $id --query 'CommandInvocations[0].Status'
  } while ($status -in 'None', 'Pending', 'InProgress', 'Delayed')
  Invoke-Aws ssm get-command-invocation --command-id $id --instance-id $server --query '[StandardOutputContent,StandardErrorContent]' | Write-Host
  if ($status -ne 'Success') { throw "The update did not go live ($status)" }
  # a new server machine installs this release by itself
  [IO.File]::WriteAllText($mark, $release)
  Invoke-Aws s3 cp $mark "s3://$bucket/live" --only-show-errors
  Write-Host "Release $release is live. Lift the pause in the back office."
} finally { Remove-Item $file, $mark -ErrorAction SilentlyContinue }
