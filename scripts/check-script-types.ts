import { relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { expandTestCommand, readTestScripts } from './test-workflow-commands';
import { createTestWorkflowPlan, flattenTestWorkflowCommands, parseTestWorkflowRequest } from './test-workflow-policy';

const root = resolve(import.meta.dir, '..');
const configPath = resolve(import.meta.dir, 'tsconfig.json');
const config = ts.readConfigFile(configPath, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config ?? {}, ts.sys, import.meta.dir, { noEmit: true }, configPath);

// Read the same aliases and plan as the runner. Never execute or load test modules here.
const scripts = readTestScripts(root, 'test:unit');
const quick = createTestWorkflowPlan(parseTestWorkflowRequest(['quick']));
const commands = [{ args: ['run', 'test:unit'] }, ...flattenTestWorkflowCommands(quick)];
const roots = new Set(parsed.fileNames);
for (const command of commands.flatMap(entry => expandTestCommand(entry, scripts))) {
  const file = command.args[0];
  if (file && /\.[cm]?tsx?$/.test(file)) roots.add(resolve(root, file));
}

const program = ts.createProgram({ rootNames: [...roots], options: parsed.options, projectReferences: parsed.projectReferences });
const diagnostics = [...(config.error ? [config.error] : []), ...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.length) {
  console.error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: name => ts.sys.useCaseSensitiveFileNames ? name : name.toLowerCase(),
    getCurrentDirectory: () => root,
    getNewLine: () => ts.sys.newLine
  }));
  process.exitCode = 1;
} else {
  const count = program.getSourceFiles().filter(file => !file.isDeclarationFile &&
    relative(root, file.fileName).startsWith('scripts' + sep)).length;
  console.log(`Script type checking passed for ${count} files including unit and quick checks`);
}
