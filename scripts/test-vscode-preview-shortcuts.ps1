param(
  [Parameter(Mandatory=$true)][string]$CodePath,
  [ValidateRange(1024,65535)][int]$Port=9347
)
$ErrorActionPreference='Stop'
if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
  throw 'The debugging port is already in use; choose another -Port.'
}
$repoRoot=Split-Path $PSScriptRoot -Parent
$codeExecutable=(Resolve-Path -LiteralPath $CodePath).Path
$output=Join-Path $repoRoot ('.local/probes/preview-shortcuts-'+[guid]::NewGuid().ToString('N'))
$profileDirectory=Join-Path $output 'profile'
$profileUser=Join-Path $profileDirectory 'User'
$workspace=Join-Path $output 'workspace'
$extensions=Join-Path $output 'extensions'
New-Item -ItemType Directory -Force $profileUser,$workspace,$extensions | Out-Null
$selectionCommandDouble=@'
const vscode = require('vscode');
exports.activate = context => {
  const attachments = [];
  context.subscriptions.push(
    vscode.commands.registerCommand('__SELECTION_COMMAND__', () => {
      const { document, selection } = vscode.window.activeTextEditor;
      const endLine = selection.end.line + Number(selection.end.character !== 0 || selection.start.line === selection.end.line);
      attachments.push({ path: document.uri.fsPath, startLine: selection.start.line + 1, endLine, text: document.getText(selection) });
    })
  );
  return attachments;
};
'@
foreach ($target in @(
  @{ publisher='openai'; name='chatgpt'; command='chatgpt.addToThread' },
  @{ publisher='anthropic'; name='claude-code'; command='claude-vscode.insertAtMention' }
)) {
  $extensionDirectory=Join-Path $extensions "$($target.publisher).$($target.name)-0.0.0"
  New-Item -ItemType Directory $extensionDirectory | Out-Null
  @{
    name=$target.name; publisher=$target.publisher; version='0.0.0'; engines=@{ vscode='^1.94.0' }
    main='./index.cjs'; activationEvents=@("onCommand:$($target.command)")
  } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $extensionDirectory 'package.json') -Encoding utf8
  $selectionCommandDouble.Replace('__SELECTION_COMMAND__', $target.command) |
    Set-Content -LiteralPath (Join-Path $extensionDirectory 'index.cjs') -Encoding utf8
}
@'
[
  {"key":"ctrl+alt+p","command":"workbench.action.showCommands"},
  {"key":"ctrl+alt+o","command":"workbench.action.quickOpen"},
  {"key":"ctrl+k ctrl+m","command":"workbench.action.showCommands"}
]
'@ | Set-Content -LiteralPath (Join-Path $profileUser 'keybindings.json') -Encoding utf8
'{"git.openRepositoryInParentFolders":"never","workbench.startupEditor":"none","window.menuStyle":"custom"}' | Set-Content -LiteralPath (Join-Path $profileUser 'settings.json') -Encoding utf8
$env:MEO_SHORTCUT_OUTPUT=$output
$env:MEO_SHORTCUT_BROWSER_URL='http://127.0.0.1:'+ $Port
$entry=Join-Path $PSScriptRoot 'test-vscode-preview-shortcuts.cjs'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$launchArgs=@('--new-window','--skip-welcome','--skip-release-notes','--disable-updates','--disable-workspace-trust',('--remote-debugging-port='+$Port),('--user-data-dir="'+$profileDirectory+'"'),('--extensions-dir="'+$extensions+'"'),('--extensionDevelopmentPath="'+$repoRoot+'"'),('--extensionTestsPath="'+$entry+'"'),('"'+$workspace+'"'))
$child=Start-Process -FilePath $codeExecutable -ArgumentList $launchArgs -WindowStyle Hidden -RedirectStandardOutput (Join-Path $output 'stdout.log') -RedirectStandardError (Join-Path $output 'stderr.log') -PassThru
try {
  if (-not $child.WaitForExit(180000)) {
    $child.Kill($true)
    throw 'VS Code shortcut checks timed out after 180 seconds.'
  }
  Write-Output ('Report: '+(Join-Path $output 'result.json'))
  if ($child.ExitCode -ne 0) { throw ('VS Code shortcut checks failed with exit code '+$child.ExitCode) }
  Get-Content -LiteralPath (Join-Path $output 'result.json') -Raw
} finally {
  if (-not $child.HasExited) { $child.Kill($true) }
  Remove-Item Env:MEO_SHORTCUT_OUTPUT,Env:MEO_SHORTCUT_BROWSER_URL -ErrorAction SilentlyContinue
}
