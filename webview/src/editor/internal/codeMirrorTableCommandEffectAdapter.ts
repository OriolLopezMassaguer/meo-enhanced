import type {
  TableCommandEffect,
  TableCommandEffectExecutor,
  TableCommandInput
} from '../../application/tableCommand';
import type {
  TableCommandEditorTarget,
  TableCommandTransactionPlan
} from '../tableCommandAdapter';
import { executeTableCellCommitBoundary } from '../tableCellInteraction';

type ExecuteCommandEffect = Extract<TableCommandEffect, { readonly type: 'executeCommand' }>;
type RestoreInteractionEffect = Extract<TableCommandEffect, { readonly type: 'restoreInteraction' }>;

export type CodeMirrorTableCommandEffectAdapterOptions = {
  resolveTarget(tableId: string): TableCommandEditorTarget | null;
  whileReplacing(tableId: string, tableFrom: number, run: () => void): void;
  reportError(error: unknown): void;
  dispose(): void;
};

export type CodeMirrorTableCommandEffectAdapter = TableCommandEffectExecutor;

/**
 * Executes one Application effect against CodeMirror and the active table DOM.
 * Transaction builders remain Editor-internal; this adapter guarantees that
 * atomic commands dispatch their pending edits, command change and provenance
 * as one CodeMirror transaction.
 */
export function createCodeMirrorTableCommandEffectAdapter(
  options: CodeMirrorTableCommandEffectAdapterOptions
): CodeMirrorTableCommandEffectAdapter {
  let disposed = false;
  const pendingRestores = new Map<number, () => void>();
  const immediate = (completion: TableCommandInput | null) => ({
    immediateCompletion: completion,
    completion: Promise.resolve(completion)
  });

  const complete = (
    effect: ExecuteCommandEffect
  ): TableCommandInput => {
    const target = options.resolveTarget(effect.target.tableId);
    if (!target) {
      return { type: 'commandCompleted', commandId: effect.commandId, outcome: 'no-op' };
    }

    const plan = target.buildAtomicCommandTransaction({ command: effect.command, target: effect.target });
    if (plan.restoreInteraction) pendingRestores.set(effect.commandId, plan.restoreInteraction);
    executeTableCellCommitBoundary(plan.confirmations ?? [], () => {
      const { transaction, replacementTableFrom } = plan;
      if (!transaction) return;
      for (const confirmation of plan.confirmations ?? []) confirmation.applied = true;
      const dispatch = () => {
        const apply = () => target.view.dispatch({ userEvent: 'input.table-command', ...transaction });
        if (replacementTableFrom === undefined) apply();
        else options.whileReplacing(effect.target.tableId, replacementTableFrom, apply);
      };
      if (plan.preserveViewport) target.preserveViewport(dispatch);
      else dispatch();
      plan.afterDispatch?.();
    });
    return { type: 'commandCompleted', commandId: effect.commandId, outcome: plan.outcome };
  };

  return {
    execute(effect) {
      if (disposed) return immediate(null);

      switch (effect.type) {
        case 'executeCommand':
          try {
            return immediate(complete(effect));
          } catch (error) {
            options.reportError(error);
            return immediate({ type: 'commandFailed', commandId: effect.commandId });
          }

        case 'restoreInteraction':
          try {
            const restore = pendingRestores.get(effect.commandId);
            pendingRestores.delete(effect.commandId);
            restore?.();
          } catch (error) {
            options.reportError(error);
          }
          return immediate(null);
      }
    },
    externalDocumentPresented() {
      if (disposed) return;
      pendingRestores.clear();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pendingRestores.clear();
      options.dispose();
    }
  };
}
