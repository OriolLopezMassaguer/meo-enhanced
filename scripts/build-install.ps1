#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Builds the MEO Enhanced VSIX and installs it into a locally installed
    VS Code family editor.

.DESCRIPTION
    Runs the same sequence CONTRIBUTING.md documents for a local release
    candidate:

        bun install --frozen-lockfile   (dependency refresh, skippable)
        vsce package --no-dependencies  (runs vscode:prepublish -> bun run build)
        code --install-extension <vsix> --force

    `vsce package` invokes the `vscode:prepublish` script itself, so the build
    is not run separately: doing so would compile the Webview and the extension
    bundles twice. Dependency detection is disabled because this repository
    installs with Bun, not npm or yarn.

.PARAMETER Editor
    Which editor CLIs to install into. Accepts code, code-insiders, cursor,
    windsurf. Defaults to code. Several may be given.

.PARAMETER SkipDependencies
    Do not run `bun install --frozen-lockfile`. Use when dependencies are known
    to be current and only a rebuild is wanted.

.PARAMETER Verify
    Run `bun run typecheck` before packaging and `bun run package:check` after
    it. Slower, but matches the CI gates.

.PARAMETER PackageOnly
    Build and package the VSIX but do not install it.

.PARAMETER Out
    Output path for the VSIX. Defaults to <repo>/meo-enhanced-<version>.vsix.

.PARAMETER CleanVsix
    Delete other meo-enhanced-*.vsix files in the repository root after a
    successful package, so only the fresh build remains.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/build-install.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/build-install.ps1 -Editor code,cursor -SkipDependencies

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/build-install.ps1 -Verify -CleanVsix

.NOTES
    Runs on Windows PowerShell 5.1 and on PowerShell 7+ (pwsh).
#>
[CmdletBinding()]
param(
    [ValidateSet('code', 'code-insiders', 'cursor', 'windsurf')]
    [string[]]$Editor = @('code'),
    [switch]$SkipDependencies,
    [switch]$Verify,
    [switch]$PackageOnly,
    [string]$Out,
    [switch]$CleanVsix
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = Split-Path -Parent $PSScriptRoot
$startedAt = Get-Date

function Write-Step {
    param([string]$Message)
    Write-Host ''
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Invoke-Checked {
    param(
        [Parameter(Mandatory)][string]$Exe,
        [Parameter(Mandatory)][string[]]$Arguments,
        [Parameter(Mandatory)][string]$What
    )
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$What failed with exit code $LASTEXITCODE."
    }
}

function Resolve-EditorCli {
    param([Parameter(Mandatory)][string]$Name)
    $command = Get-Command $Name -ErrorAction SilentlyContinue
    if ($null -eq $command) { return $null }
    return $command.Source
}

Push-Location $repoRoot
try {
    if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
        throw 'Bun is not on PATH. Install it from https://bun.sh/ and reopen the shell.'
    }

    $manifest = Get-Content -Raw -Path (Join-Path $repoRoot 'package.json') | ConvertFrom-Json
    $version = $manifest.version
    Write-Host "MEO Enhanced $version  (repo: $repoRoot)" -ForegroundColor Green

    # Resolve the install targets before spending minutes on a build.
    $targets = @()
    if (-not $PackageOnly) {
        foreach ($name in $Editor) {
            $cli = Resolve-EditorCli -Name $name
            if ($null -eq $cli) {
                throw "The '$name' CLI is not on PATH. Add it (VS Code: Command Palette -> Shell Command: Install 'code' command in PATH), choose another -Editor, or pass -PackageOnly."
            }
            $targets += [pscustomobject]@{ Name = $name; Path = $cli }
        }
    }

    if (-not $Out) {
        $Out = Join-Path $repoRoot "meo-enhanced-$version.vsix"
    }
    $Out = [System.IO.Path]::GetFullPath($Out)

    if (-not $SkipDependencies) {
        Write-Step 'Installing locked dependencies (bun install --frozen-lockfile)'
        Invoke-Checked -Exe 'bun' -Arguments @('install', '--frozen-lockfile') -What 'bun install'
    }
    else {
        Write-Step 'Skipping dependency install (-SkipDependencies)'
    }

    if ($Verify) {
        Write-Step 'Type checking (bun run typecheck)'
        Invoke-Checked -Exe 'bun' -Arguments @('run', 'typecheck') -What 'typecheck'
    }

    # vsce runs vscode:prepublish, which is `bun run build`: the Webview bundle
    # plus the extension, export, docx and puppeteer runtimes.
    Write-Step "Building and packaging (vsce package -> $Out)"
    Invoke-Checked -Exe 'bun' -Arguments @('x', 'vsce', 'package', '--no-dependencies', '--out', $Out) -What 'vsce package'

    if (-not (Test-Path -LiteralPath $Out)) {
        throw "vsce reported success but $Out does not exist."
    }

    if ($Verify) {
        Write-Step 'Checking the packaged artifact (bun run package:check)'
        Invoke-Checked -Exe 'bun' -Arguments @('run', 'package:check') -What 'package:check'
    }

    if ($CleanVsix) {
        $stale = Get-ChildItem -LiteralPath $repoRoot -Filter 'meo-enhanced-*.vsix' -File |
            Where-Object { $_.FullName -ne $Out }
        foreach ($file in $stale) {
            Write-Host "Removing stale package $($file.Name)" -ForegroundColor DarkGray
            Remove-Item -LiteralPath $file.FullName -Force -Confirm:$false
        }
    }

    foreach ($target in $targets) {
        Write-Step "Installing into $($target.Name)"
        Invoke-Checked -Exe $target.Path -Arguments @('--install-extension', $Out, '--force') -What "$($target.Name) --install-extension"
    }

    $size = [math]::Round((Get-Item -LiteralPath $Out).Length / 1MB, 2)
    $elapsed = [math]::Round(((Get-Date) - $startedAt).TotalSeconds, 1)
    Write-Host ''
    Write-Host "Done in ${elapsed}s. Package: $Out (${size} MB)" -ForegroundColor Green
    if ($targets.Count -gt 0) {
        Write-Host "Installed into: $(($targets | ForEach-Object { $_.Name }) -join ', ')" -ForegroundColor Green
        Write-Host 'Reload the editor window (Developer: Reload Window) to pick up the new build.' -ForegroundColor Yellow
    }
}
finally {
    Pop-Location
}
