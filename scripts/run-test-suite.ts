import { spawnSync } from 'node:child_process';
import { expandTestCommand, readTestScripts } from './test-workflow-commands';

const [name, ...extra] = process.argv.slice(2);
if (!name || extra.length) throw new Error('Expected one test suite name');
const scripts = readTestScripts(process.cwd(), name);
const commands = expandTestCommand({ args: ['run', name] }, scripts);
for (const { runtime, args } of commands) {
  console.log(`$ ${runtime ?? 'bun'} ${args.join(' ')}`);
  const child = spawnSync(runtime === 'node' ? 'node' : process.execPath, args, { stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}
