param(
  [Parameter(Mandatory=$true)][string]$Document,
  [Parameter(Mandatory=$true)][string]$CodePath,
  [ValidateRange(1024,65535)][int]$Port=9341,
  [switch]$Profile,
  [switch]$Trace,
  [switch]$Visible,
  [switch]$ColdInput,
  [ValidateSet('startup','interaction','opening','reading','lifecycle')][string]$Scenario='startup',
  [ValidateSet('live','source','preview')][string]$OpeningMode='live',
  [ValidateSet('live','source')][string]$OpeningSwitch,
  [ValidateSet('original','rich','code','table','table-first','leading','cover','localcover')][string]$OpeningContent='original',
  [switch]$CheckNavigation,
  [switch]$CheckRichNavigation,
  [switch]$RememberSource,
  [switch]$ShortOpening,
  [switch]$TailImage,
  [switch]$ExistingOpening,
  [switch]$WaitForFull,
  [ValidateRange(0,2147483647)][int]$ImageLine=0,
  [switch]$ResourceCampaign,
  [switch]$ConfirmLongRun,
  [string]$ImagePath,
  [string]$ExtensionPath
)
$ErrorActionPreference='Stop'
if ($ColdInput -and $Scenario -ne 'interaction') { throw 'ColdInput requires the interaction scenario.' }
if ($CheckNavigation -and $Scenario -ne 'opening') { throw 'CheckNavigation requires the opening scenario.' }
if ($CheckRichNavigation -and (!$CheckNavigation -or $OpeningContent -ne 'leading' -or $ShortOpening -or $OpeningMode -eq 'source')) {
  throw 'CheckRichNavigation requires a full leading fixture, CheckNavigation and a rendered mode.'
}
if ($RememberSource -and ($Scenario -ne 'opening' -or $OpeningMode -ne 'source')) { throw 'RememberSource requires a Source opening.' }
if ($OpeningSwitch -and ($Scenario -ne 'opening' -or $OpeningMode -ne 'preview' -or $OpeningContent -ne 'leading' -or $WaitForFull)) {
  throw 'OpeningSwitch requires an immediate Preview opening with leading content.'
}
if ($OpeningContent -ne 'original' -and $Scenario -ne 'opening') { throw 'Rich fixtures require opening.' }
if ($WaitForFull -and $Scenario -ne 'opening') { throw 'WaitForFull requires the opening scenario.' }
if ($ExistingOpening -and $Scenario -ne 'opening') { throw 'ExistingOpening requires the opening scenario.' }
if ($ShortOpening -and ($Scenario -ne 'opening' -or $OpeningContent -eq 'original')) { throw 'ShortOpening requires a rich opening fixture.' }
if ($TailImage -and ($Scenario -ne 'opening' -or !$CheckNavigation -or $OpeningContent -ne 'leading')) { throw 'TailImage requires opening with leading content and CheckNavigation.' }
if ($ResourceCampaign -and ($Scenario -ne 'lifecycle' -or -not $ConfirmLongRun -or -not $ImagePath)) {
  throw 'ResourceCampaign requires lifecycle, ImagePath and explicit ConfirmLongRun authorization.'
}
if (($ConfirmLongRun -or $ImagePath) -and -not $ResourceCampaign) { throw 'ConfirmLongRun and ImagePath require ResourceCampaign.' }
if ($Profile -and $Scenario -in @('interaction','lifecycle')) { throw 'Interaction and lifecycle samples must run without the startup CPU profiler.' }
if ($Trace -and ($Profile -or ($Scenario -ne 'reading' -and -not ($Scenario -eq 'interaction' -and $ColdInput)))) { throw 'Trace requires reading or interaction with ColdInput, without Profile; collect timings separately.' }
if ($ImageLine -and $Scenario -ne 'reading') { throw 'ImageLine is only used by the reading scenario.' }
if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
  throw 'The debugging port is already in use; choose another -Port.'
}
$repoRoot=Split-Path $PSScriptRoot -Parent
if (-not $ExtensionPath) { $ExtensionPath=$repoRoot }
$documentPath=(Resolve-Path -LiteralPath $Document).Path
$codeExecutable=(Resolve-Path -LiteralPath $CodePath).Path
$output=Join-Path $repoRoot ('.local/probes/'+$Scenario+'-'+[guid]::NewGuid().ToString('N'))
$profileDirectory=Join-Path $output 'profile'
$workspace=Join-Path $output 'workspace'
$extensions=Join-Path $output 'extensions'
New-Item -ItemType Directory -Force $profileDirectory,$workspace,$extensions | Out-Null
$env:MEO_PERF_DOCUMENT=$documentPath
$env:MEO_OPENING_MODE=$OpeningMode
$env:MEO_OPENING_SWITCH=$OpeningSwitch
$env:MEO_OPENING_CONTENT=$OpeningContent
$env:MEO_OPENING_NAVIGATION=if($CheckNavigation){'1'}else{'0'}
$env:MEO_OPENING_RICH_NAVIGATION=if($CheckRichNavigation){'1'}else{'0'}
$env:MEO_OPENING_REMEMBER_SOURCE=if($RememberSource){'1'}else{'0'}
$env:MEO_OPENING_SHORT=if($ShortOpening){'1'}else{'0'}
$env:MEO_OPENING_TAIL_IMAGE=if($TailImage){'1'}else{'0'}
$env:MEO_OPENING_EXISTING=if($ExistingOpening){'1'}else{'0'}
$env:MEO_OPENING_FULL=if($WaitForFull){'1'}else{'0'}
$env:MEO_PERF_OUTPUT=$output
$env:MEO_PERF_BROWSER_URL='http://127.0.0.1:'+ $Port
$env:MEO_PERF_PROFILE=if($Profile){'1'}else{'0'}
$env:MEO_PERF_TRACE=if($Trace){'1'}else{'0'}
$env:MEO_PERF_VISIBLE=if($Visible){'1'}else{'0'}
$env:MEO_PERF_COLD_INPUT=if($ColdInput){'1'}else{'0'}
$env:MEO_PERF_IMAGE_LINE=[string]$ImageLine
$env:MEO_PERF_RESOURCE_CAMPAIGN=if($ResourceCampaign){'1'}else{'0'}
$env:MEO_PERF_CONFIRM_LONG_RUN=if($ConfirmLongRun){'1'}else{'0'}
$env:MEO_PERF_IMAGE=if($ImagePath){(Resolve-Path -LiteralPath $ImagePath).Path}else{''}
$entry=Join-Path $PSScriptRoot ('benchmark-vscode-'+$Scenario+'.cjs')
if ($ExistingOpening) {
  node $entry --prepare-opening
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the existing opening fixture.' }
}
$launchArgs=@('--new-window','--skip-welcome','--skip-release-notes','--disable-updates','--disable-workspace-trust',('--remote-debugging-port='+$Port),('--user-data-dir="'+$profileDirectory+'"'),('--extensions-dir="'+$extensions+'"'),('--extensionDevelopmentPath="'+$ExtensionPath+'"'),('--extensionTestsPath="'+$entry+'"'),('"'+$workspace+'"'))
$windowStyle=if ($Visible) {'Normal'} else {'Hidden'}
$child=Start-Process -FilePath $codeExecutable -ArgumentList $launchArgs -WindowStyle $windowStyle -RedirectStandardOutput (Join-Path $output 'stdout.log') -RedirectStandardError (Join-Path $output 'stderr.log') -PassThru -Wait
Write-Output ('Report: '+(Join-Path $output 'result.json'))
if($child.ExitCode -ne 0){exit $child.ExitCode}
$report=Get-Content (Join-Path $output 'result.json') -Raw | ConvertFrom-Json
if ($Scenario -eq 'startup') { $report.runs | Select-Object phase,max,p95,over50,longMs | ConvertTo-Json }
elseif ($Scenario -eq 'lifecycle') {
  if ($ResourceCampaign) {
    $report | Select-Object passed,originalUnchanged,imageUnchanged,@{Name='completedRounds';Expression={$_.rounds.Count}} | ConvertTo-Json
  } else {
    $report | Select-Object passed,originalUnchanged,richOpenToEditorMs,controlOpenToEditorMs,returnCommandMs,richFrameDetached | ConvertTo-Json
  }
}
else { $report.runs | ConvertTo-Json -Depth 4 }
