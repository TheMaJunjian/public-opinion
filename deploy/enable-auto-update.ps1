# One-time interactive SSH bootstrap. OpenSSH owns the password prompt.
[CmdletBinding()]
param([string]$ExpectedCommit)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $root '.env.vps-sync.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($config.host -notmatch '^[a-zA-Z0-9][a-zA-Z0-9.:-]*$' -or
    [int]$config.port -lt 1 -or [int]$config.port -gt 65535 -or
    $config.user -cne 'root' -or $config.deployDir.TrimEnd('/') -cne '/root/projects/public-opinion/deploy') {
    throw 'Check the saved VPS address, port, user and deployment directory.'
}
$branch = 'codex/issue-first-discussions'
$sha = git -C $root rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $sha -cnotmatch '^[0-9a-f]{40}$' -or
    ($ExpectedCommit -and $ExpectedCommit -cne $sha) -or
    (git -C $root symbolic-ref --short HEAD) -cne $branch) {
    throw 'Expected the reviewed production checkout.'
}
$refs = @(git -C $root ls-remote --refs origin "refs/heads/$branch" "refs/tags/server-$sha")
if ($LASTEXITCODE -ne 0 -or $refs -cnotcontains "$sha`trefs/heads/$branch" -or
    $refs -cnotcontains "$sha`trefs/tags/server-$sha") {
    throw 'Wait for the deployed branch to publish this exact release.'
}
$digest = git -C $root show "${sha}:deploy/verify-release.mjs" | node --input-type=module - $sha
if ($LASTEXITCODE -ne 0 -or $digest -cnotmatch '^[0-9a-f]{64}$') {
    throw 'The production push has not passed all release checks.'
}
# Only a validated, full SHA is substituted into this fixed command. The remote
# installer checks the workflow, previous branch and running image before switching.
$command = 'bash -o pipefail -c ''cd /root/projects/public-opinion && export GIT_TERMINAL_PROMPT=0 && git fetch --no-tags origin refs/heads/codex/issue-first-discussions && test "$(git rev-parse FETCH_HEAD)" = COMMIT && git show COMMIT:deploy/install-auto-update.sh | bash -s -- COMMIT'''
Write-Host "Gonglun - enable production updates for $branch"
Write-Host "First release: $sha"
Write-Host 'Check the host in the OpenSSH prompt. Password input is hidden. Press Ctrl+C to cancel.'
& ssh.exe -t -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ClearAllForwardings=yes -o ForwardAgent=no `
    -o ConnectTimeout=15 -o ServerAliveInterval=20 -o ServerAliveCountMax=6 `
    -p ([int]$config.port) ("root@" + $config.host) ($command.Replace('COMMIT', $sha))
if ($LASTEXITCODE -ne 0) { throw 'SSH or automatic update setup failed. Read the server message above.' }
