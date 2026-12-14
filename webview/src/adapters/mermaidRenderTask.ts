/** Mermaid keeps its exclusive engine lease across these task boundaries.
 * Only detached measurement/painting is sliced; no partial SVG is published. */
let deadline = 0;
let openingDeadline = 0;

// A mounted editor must yield between renderer stages. Before the first
// Live mount, let cached module imports and label measurement share one
// bounded turn so the ELK worker can run alongside editor construction.
export function hasOpeningRenderBudget(): boolean {
  const now = performance.now();
  if (openingDeadline && now >= openingDeadline) return false;
  const host = document.querySelector('#app[data-mode="live"] .editor-host[inert]');
  if (!host || host.querySelector('.cm-editor')) return false;
  openingDeadline ||= now + 48;
  return true;
}

export async function yieldMermaidRenderTask(): Promise<void> {
  if (openingDeadline && hasOpeningRenderBudget()) {
    deadline = openingDeadline;
    return;
  }
  await new Promise<void>(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
  deadline = performance.now() + 4;
}

export async function checkpointMermaidRender(): Promise<void> {
  if (performance.now() >= deadline) await yieldMermaidRenderTask();
}

export async function forEachMermaidRenderItem<T>(items: Iterable<T>, render: (item: T) => Promise<unknown>): Promise<void> {
  for (const item of items) {
    await checkpointMermaidRender();
    await render(item);
  }
}

type Config = Record<string, unknown>;

// The upstream merge already handled nulls, duplicate array entries, inherited
// keys and directives. Reproduce its copy depth without merging on every read.
function copyPlan(template: Config, depth: number): () => Config {
  const children: [string, () => unknown][] = [];
  if (depth > 0) for (const key of Object.keys(template)) {
    const value = template[key];
    if (value && typeof value === 'object') {
      children.push([key, Array.isArray(value) ? () => value.slice() : copyPlan(value as Config, depth - 1)]);
    }
  }
  return () => {
    const result = { ...template };
    for (const [key, copy] of children) result[key] = copy();
    return result;
  };
}

/** The pinned renderer replaces currentConfig on each update. Share only the
 * copy plan for that revision, never a writable configuration with a caller. */
export function createMermaidConfigReader(assign: (target: Config, source: Config) => Config) {
  let revision: Config | undefined;
  let copy: (() => Config) | undefined;
  return (source: Config): Config => {
    if (revision !== source || !copy) {
      copy = copyPlan(assign({}, source), 2);
      revision = source;
    }
    return copy();
  };
}
