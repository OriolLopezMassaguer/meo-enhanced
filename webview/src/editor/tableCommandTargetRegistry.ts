import type {
  TableCommandEditorTarget,
  TableCommandTargetRegistration
} from './tableCommandAdapter';

export type TableCommandTargetRegistry = {
  resolve(id: string): TableCommandEditorTarget | null;
  register(target: TableCommandEditorTarget): TableCommandTargetRegistration;
  whileReplacing<T>(id: string, tableFrom: number, run: () => T): T;
  dispose(): void;
};

type Replacement = {
  readonly id: string;
  readonly view: TableCommandEditorTarget['view'];
  readonly tableFrom: number;
  claimed: boolean;
};

export function createTableCommandTargetRegistry(): TableCommandTargetRegistry {
  const targets = new Map<string, TableCommandEditorTarget>();
  let targetSequence = 0;
  let disposed = false;
  let replacement: Replacement | null = null;

  return {
    resolve(id) {
      return targets.get(id) ?? null;
    },
    register(target) {
      if (disposed) return { id: '', dispose() {} };
      let id: string;
      if (replacement && !replacement.claimed && replacement.view === target.view &&
        replacement.tableFrom === target.tableFrom) {
        replacement.claimed = true;
        id = replacement.id;
      } else {
        id = `table-command-target-${++targetSequence}`;
      }
      targets.set(id, target);
      return {
        id,
        dispose() {
          if (targets.get(id) === target) targets.delete(id);
        }
      };
    },
    whileReplacing(id, tableFrom, run) {
      const target = targets.get(id);
      if (!target) return run();
      // CodeMirror can build the replacement before attaching it or retiring the
      // old DOM. Only the command's own update can transfer the registration.
      const previous = replacement;
      replacement = { id, view: target.view, tableFrom, claimed: false };
      try {
        return run();
      } finally {
        replacement = previous;
      }
    },
    dispose() {
      disposed = true;
      targets.clear();
    }
  };
}
