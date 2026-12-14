import { NodeProp, Tree, TreeBuffer, type NodeSet } from '@lezer/common';

type SyntaxObject = Tree | TreeBuffer;
type TreeRecord = { readonly id: number; readonly node: Tree; readonly branches: readonly number[] };
export type MarkdownTreeTransfer = { readonly root: number; readonly count: number;
  readonly records: Float64Array; readonly buffers: Uint16Array };

/** Lezer reuses Markdown blocks but can allocate all their anonymous balancing
 * parents again. Rejoin only groups whose exact child identities, relative
 * positions and per-node properties survived. Named blocks remain parser-owned. */
export function reuseMarkdownTreeGroups(tree: Tree, previous?: Tree): Tree {
  if (!previous || tree === previous || tree.type !== previous.type || tree.children.length !== previous.children.length) return tree;
  let unchanged = tree.type.isAnonymous && tree.length === previous.length;
  let children: SyntaxObject[] | undefined;
  for (let index = 0; index < tree.children.length; index++) {
    const child = tree.children[index]!, prior = previous.children[index]!;
    const shared = child !== prior && child instanceof Tree && child.type.isAnonymous && prior instanceof Tree
      ? reuseMarkdownTreeGroups(child, prior) : child;
    if (shared !== child) (children ??= tree.children.slice())[index] = shared;
    if (shared !== prior || tree.positions[index] !== previous.positions[index]) unchanged = false;
  }
  if (unchanged) {
    const props = tree.propValues, oldProps = previous.propValues;
    if (props.length === oldProps.length && props.every(([id, value], index) =>
      oldProps[index]![0] === id && oldProps[index]![1] === value)) return previous;
  }
  return children ? new Tree(tree.type, children, tree.positions, tree.length, tree.propValues) : tree;
}

// Equal inline syntax says nothing about the underlying text. A negative
// child ID copies a layout, a positive ID reuses the actual immutable Tree,
// and zero introduces a packed TreeBuffer. Only positive IDs name records.
function sameNode(node: Tree, prior: Tree): boolean {
  return node.type === prior.type && node.length === prior.length
    && node.prop(NodeProp.contextHash) === prior.prop(NodeProp.contextHash)
    && node.prop(NodeProp.lookAhead) === prior.prop(NodeProp.lookAhead);
}

function sameLayout(node: Tree, buffer: SyntaxObject, prior: Tree): boolean {
  const other = prior.children[0]!;
  if (node.positions[0] !== prior.positions[0] || !sameNode(node, prior)) return false;
  if (buffer instanceof Tree) return other instanceof Tree && sameNode(buffer, other);
  if (!(other instanceof TreeBuffer) || buffer.set !== other.set || buffer.length !== other.length
    || buffer.buffer.length !== other.buffer.length) return false;
  if (buffer === other) return true;
  const a = buffer.buffer, b = other.buffer;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Only a single balancing level may be repeated. Bound both the expansion
// of each reference and the work between cooperative receiver checkpoints.
const maxLayoutGroup = 8;

function pack(root: number, records: readonly TreeRecord[], fields: number, units: number): MarkdownTreeTransfer {
  const metadata = new Float64Array(fields), buffers = new Uint16Array(units);
  let cursor = 0, offset = 0;
  for (const { id, node, branches } of records) {
    metadata[cursor++] = id; metadata[cursor++] = node.length;
    metadata[cursor++] = node.type.id; metadata[cursor++] = node.children.length;
    metadata[cursor++] = node.prop(NodeProp.contextHash) ?? NaN;
    metadata[cursor++] = node.prop(NodeProp.lookAhead) ?? NaN;
    for (let index = 0, branch = 0; index < node.children.length; index++) {
      const child = node.children[index]!;
      if (child instanceof TreeBuffer) {
        metadata[cursor++] = 0; metadata[cursor++] = node.positions[index]!;
        metadata[cursor++] = child.length; metadata[cursor++] = child.buffer.length;
        buffers.set(child.buffer, offset); offset += child.buffer.length;
      } else {
        metadata[cursor++] = branches[branch++]!; metadata[cursor++] = node.positions[index]!;
      }
    }
  }
  return { root, count: records.length, records: metadata, buffers };
}

/** Roots own graph edges, so exchanging one revision retires only branches that
 * are no longer shared. No whole-tree sweep or unbounded revision cache. */
class RetainedNodes {
  readonly entries = new Map<number, { node: Tree; children: readonly number[]; references: number }>();
  private root = 0;
  constructor(private readonly retire: (node: Tree) => void = () => {}) {}

  add(id: number, node: Tree, children: readonly number[]) {
    if (this.entries.has(id)) throw new Error('Duplicate Markdown syntax node');
    for (const child of children) {
      const entry = this.entries.get(Math.abs(child));
      if (!entry) throw new Error('Unknown Markdown syntax child');
      entry.references++;
    }
    this.entries.set(id, { node, children, references: 0 });
  }

  *selectSteps(id: number): Generator<void, Tree> {
    const entry = this.entries.get(id);
    if (!(entry?.node instanceof Tree)) throw new Error('Unknown Markdown syntax root');
    entry.references++;
    const previous = this.root; this.root = id;
    if (previous) yield* this.releaseSteps(previous);
    return entry.node;
  }

  select(id: number): Tree {
    const steps = this.selectSteps(id);
    for (;;) { const next = steps.next(); if (next.done) return next.value; }
  }

  private *releaseSteps(id: number): Generator<void> {
    const pending = [id];
    let work = 0;
    while (pending.length) {
      const current = pending.pop()!, entry = this.entries.get(current)!;
      if (!--entry.references) {
        this.entries.delete(current); this.retire(entry.node);
        for (const child of entry.children) pending.push(Math.abs(child));
      }
      if (++work % 128 === 0) yield;
    }
  }

  clear() {
    for (const entry of this.entries.values()) this.retire(entry.node);
    this.entries.clear(); this.root = 0;
  }
}

/** Encode only newly allocated immutable branches. Two aggregate buffers cross
 * threads; the parser retains its originals for incremental reuse. */
export function createMarkdownTreeEncoder() {
  const ids = new WeakMap<Tree, number>();
  const retained = new RetainedNodes(node => ids.delete(node));
  let sequence = 0;
  return {
    encode(tree: Tree): { value: MarkdownTreeTransfer; transfers: ArrayBuffer[] } {
      const records: TreeRecord[] = [];
      // Bounded, packet-local candidates. Collisions only lose compression.
      const layouts: TreeRecord[] = [];
      const groups: TreeRecord[] = [];
      let fields = 0, units = 0;
      const encode = (node: Tree): number => {
        const known = ids.get(node);
        if (known !== undefined) return known;
        if (node.prop(NodeProp.mounted)) throw new Error('Only outer Markdown syntax can cross this boundary');
        const buffer = node.children[0];
        let slot = -1;
        if (node !== tree && node.children.length === 1 && buffer
          && (buffer instanceof TreeBuffer || !buffer.children.length && !buffer.prop(NodeProp.mounted))) {
          const shape = buffer instanceof TreeBuffer ? buffer.buffer.length * 7 + (buffer.buffer[1] ?? 0) : buffer.type.id;
          slot = (node.type.id * 977 + node.length * 31 + shape) & 4095;
          const prior = layouts[slot];
          if (prior && sameLayout(node, buffer, prior.node)) return -prior.id;
        }
        const branches: number[] = [];
        for (const child of node.children) {
          if (child instanceof TreeBuffer) {
            fields += 2; units += child.buffer.length;
          } else branches.push(encode(child));
        }
        // All edges must already be layout copies. A shared subtree or an
        // inline buffer must keep its own identity and accounting.
        let group = -1;
        if (node !== tree && node.type.isAnonymous && branches.length === node.children.length
          && branches.length >= 2 && branches.length <= maxLayoutGroup
          && branches.every((id, i) => {
            const child = node.children[i];
            return id < 0 && child instanceof Tree && !child.type.isAnonymous;
          })) {
          let hash = node.length;
          for (const id of branches) hash = (hash * 31 + id) | 0;
          group = hash & 4095;
          const prior = groups[group];
          if (prior && sameNode(node, prior.node) && branches.length === prior.branches.length
            && branches.every((id, i) => id === prior.branches[i] && node.positions[i] === prior.node.positions[i])) {
            return -prior.id;
          }
        }
        const id = ++sequence;
        fields += 6 + node.children.length * 2;
        const record = { id, node, branches };
        if (group >= 0) groups[group] = record;
        if (slot >= 0) layouts[slot] = record;
        records.push(record);
        retained.add(id, node, branches);
        ids.set(node, id);
        return id;
      };
      try {
        const root = encode(tree);
        retained.select(root);
        const value = pack(root, records, fields, units);
        return { value, transfers: [value.records.buffer as ArrayBuffer, value.buffers.buffer as ArrayBuffer] };
      } catch (error) { retained.clear(); throw error; }
    },
    get retainedNodes() { return retained.entries.size; },
    clear: () => retained.clear()
  };
}

/** Every response must be accepted in wire order, even if its presentation is
 * obsolete: a later patch can refer to its shared branches. */
export function createMarkdownTreeReceiver(nodeSet: NodeSet) {
  const retained = new RetainedNodes();
  let generation = 0, receiving = false;
  const clear = () => { generation++; retained.clear(); };
  function* receiveSteps(value: MarkdownTreeTransfer): Generator<void, Tree> {
    try {
      if (!(value.records instanceof Float64Array) || !(value.buffers instanceof Uint16Array)
        || !Number.isSafeInteger(value.count) || value.count < 0
        || !Number.isSafeInteger(value.root) || value.root <= 0) throw new Error('Invalid Markdown syntax packet');
      let cursor = 0, count = 0, bufferOffset = 0;
      const fields = value.records;
      const layoutProps = new Map<number, Tree['propValues']>();
      let work = 0;
      function copyLayout(id: number, allowGroup: boolean): Tree {
        const entry = retained.entries.get(-id);
        if (!entry || id >= 0) throw new Error('Invalid Markdown syntax layout');
        const layout = entry.node;
        let props = layoutProps.get(id);
        if (!props) layoutProps.set(id, props = layout.propValues);
        work++;
        if (allowGroup && layout.type.isAnonymous && entry.children.length >= 2
          && entry.children.length <= maxLayoutGroup && entry.children.length === layout.children.length) {
          return new Tree(layout.type, entry.children.map(child => copyLayout(child, false)), layout.positions, layout.length, props);
        }
        const leaf = layout.children[0];
        if (layout.children.length !== 1 || !leaf || leaf instanceof Tree && leaf.children.length) {
          throw new Error('Invalid Markdown syntax layout');
        }
        // Text-dependent caches use Tree identity. Only packed syntax and
        // relative positions may be shared between different blocks.
        const content = leaf instanceof TreeBuffer ? layout.children
          : [new Tree(leaf.type, [], [], leaf.length, leaf.propValues)];
        return new Tree(layout.type, content, layout.positions, layout.length, props);
      }
      while (cursor < fields.length) {
        if (fields.length - cursor < 6) throw new Error('Truncated Markdown syntax record');
        const id = fields[cursor++]!, length = fields[cursor++]!, kind = fields[cursor++]!;
        if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(length) || length < 0) {
          throw new Error('Invalid Markdown syntax record');
        }
        count++;
        const type = nodeSet.types[kind], childCount = fields[cursor++]!;
        if (!Number.isInteger(kind) || !type || !Number.isSafeInteger(childCount) || childCount < 0
          || fields.length - cursor < 2 || childCount > (fields.length - cursor - 2) / 2) throw new Error('Invalid Markdown syntax children');
        const contextHash = fields[cursor++]!, lookAhead = fields[cursor++]!;
        if (!Number.isNaN(contextHash) && !Number.isSafeInteger(contextHash)
          || !Number.isNaN(lookAhead) && (!Number.isSafeInteger(lookAhead) || lookAhead < 0)) throw new Error('Invalid Markdown syntax properties');
        const children: SyntaxObject[] = [], ids: number[] = [], positions: number[] = [];
        for (let index = 0; index < childCount; index++) {
          const childId = fields[cursor++]!, position = fields[cursor++]!;
          let node: SyntaxObject | undefined;
          if (childId === 0) {
            const size = fields[cursor++]!, units = fields[cursor++]!;
            if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(units) || units < 0
              || units % 4 || units > value.buffers.length - bufferOffset) throw new Error('Invalid Markdown syntax buffer');
            // A surviving branch must not pin the old aggregate buffer.
            node = new TreeBuffer(value.buffers.slice(bufferOffset, bufferOffset + units), size, nodeSet);
            bufferOffset += units;
          } else if (childId < 0) {
            node = copyLayout(childId, true);
            ids.push(childId);
            if (work >= 128) { work = 0; yield; }
          } else {
            node = retained.entries.get(childId)?.node;
            ids.push(childId);
          }
          if (!Number.isSafeInteger(childId) || !node || !Number.isSafeInteger(position) || position < 0
            || position + node.length > length || index > 0 && position < positions[index - 1]!) throw new Error('Invalid Markdown syntax position');
          children.push(node); positions.push(position);
        }
        const props: NonNullable<ConstructorParameters<typeof Tree>[4]>[number][] = [];
        if (!Number.isNaN(contextHash)) props.push([NodeProp.contextHash, contextHash]);
        if (!Number.isNaN(lookAhead)) props.push([NodeProp.lookAhead, lookAhead]);
        retained.add(id, new Tree(type, children, positions, length, props), ids);
        if (++work >= 128) { work = 0; yield; }
      }
      if (count !== value.count || bufferOffset !== value.buffers.length) throw new Error('Invalid Markdown syntax packet length');
      return yield* retained.selectSteps(value.root);
    } catch (error) { clear(); throw error; }
  }
  return {
    receive(value: MarkdownTreeTransfer): Tree {
      if (receiving) throw new Error('Concurrent Markdown syntax reception');
      receiving = true;
      try {
        const steps = receiveSteps(value);
        for (;;) { const next = steps.next(); if (next.done) return next.value; }
      } finally { receiving = false; }
    },
    async receiveAsync(value: MarkdownTreeTransfer, yieldToHost: () => Promise<void>): Promise<Tree> {
      if (receiving) throw new Error('Concurrent Markdown syntax reception');
      receiving = true;
      const current = generation, steps = receiveSteps(value);
      let deadline = performance.now() + 8, checkpoints = 0;
      try {
        for (;;) {
          if (current !== generation) throw new Error('Markdown syntax reception cancelled');
          const next = steps.next();
          if (next.done) return next.value;
          // Check time in small batches, with a deterministic object-work cap
          // as well. The caller yields a browser task, never just a microtask.
          if (++checkpoints >= 16 || performance.now() >= deadline) {
            await yieldToHost();
            deadline = performance.now() + 8; checkpoints = 0;
          }
        }
      } catch (error) { clear(); throw error; }
      finally { steps.return(Tree.empty); receiving = false; }
    },
    get retainedNodes() { return retained.entries.size; },
    clear
  };
}
