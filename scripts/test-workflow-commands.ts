import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestWorkflowCommand } from './test-workflow-policy';

export type TestSuites = Record<string, string[]>;
const suiteRunner = 'bun scripts/run-test-suite.ts ';

/** Keep the runner, workflow plans and staged inventory on the same ordered list. */
export function resolveTestScripts(scripts: Record<string, string>, suites: TestSuites = {}): Record<string, string> {
  const result = { ...scripts };
  for (const [name, entries] of Object.entries(suites)) {
    if (!/^test:[\w:-]+$/.test(name) || scripts[name] !== suiteRunner + name) {
      throw new Error(`Test suite has no matching package entry: ${name}`);
    }
    if (!Array.isArray(entries) || !entries.length || entries.some(entry =>
      typeof entry !== 'string' || !entry.trim() || /[&\r\n]/.test(entry))) {
      throw new Error(`Invalid test suite: ${name}. List one command per entry.`);
    }
    // This text is parsed by expandTestCommand, never executed by a shell.
    result[name] = entries.join(' && ');
  }
  for (const [name, body] of Object.entries(scripts)) {
    if (body.startsWith(suiteRunner) && !Object.hasOwn(suites, name)) throw new Error(`Missing test suite: ${name}`);
  }
  return result;
}

export function readTestScripts(root: string, requestedSuite?: string): Record<string, string> {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const { suites } = JSON.parse(readFileSync(join(root, 'scripts/test-inventory.json'), 'utf8'));
  if (requestedSuite !== undefined && !Object.hasOwn(suites ?? {}, requestedSuite)) {
    throw new Error(`Unknown test suite: ${requestedSuite}`);
  }
  return resolveTestScripts(scripts, suites);
}

export function commandIdentity(command: TestWorkflowCommand): string {
  return JSON.stringify([command.runtime ?? 'bun', command.args,
    Object.entries(command.env ?? {}).sort(([a], [b]) => a.localeCompare(b))]);
}

/** Inventory visits every package alias; execution keeps build prerequisites opaque. */
export function expandTestCommand(
  command: TestWorkflowCommand,
  scripts: Record<string, string>,
  scope: 'execution' | 'inventory' = 'execution',
  ancestors: string[] = []
): TestWorkflowCommand[] {
  const [verb, name] = command.args;
  if (verb !== 'run' || !name || scope === 'execution' && !name.startsWith('test:')) return [command];
  if (command.args.length !== 2) throw new Error(`Test alias arguments cannot be expanded: ${name}`);
  if (ancestors.includes(name)) throw new Error(`Cyclic package script: ${[...ancestors, name].join(' -> ')}`);
  const body = scripts[name];
  if (!body) throw new Error(`Missing package script: ${name}`);
  return body.split('&&').flatMap(part => {
    const text = part.trim();
    const alias = /^bun run ([\w:-]+)$/.exec(text);
    if (alias) return expandTestCommand({ ...command, args: ['run', alias[1]!] }, scripts, scope, [...ancestors, name]);
    const direct = /^(bun|node) (scripts\/[\w./-]+\.(?:ts|tsx|js|mjs|cjs))(?: ([\w=./:-]+(?: [\w=./:-]+)*))?$/.exec(text);
    if (direct) return [{ ...command, ...(direct[1] === 'node' ? { runtime: 'node' as const } : {}),
      args: [direct[2]!, ...(direct[3]?.split(' ') ?? [])] }];
    // Never drop a test hidden behind unsupported shell syntax.
    if (name === 'test' || name.startsWith('test:') || /scripts\/test-/.test(text)) {
      throw new Error(`Unsupported test command in ${name}: ${text}`);
    }
    return [];
  });
}
