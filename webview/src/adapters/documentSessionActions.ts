import type {
  DocumentSessionAction,
  DocumentSessionInput,
  DocumentPresentationCompletion,
  DocumentPresentationSource
} from '../../../src/application/documentSession';
import type {
  ApplyChangesMessage,
  DraftRecoveryMessage
} from '../../../src/protocol/documentSync';
import { createDocumentTextReplacement } from '../../../src/foundation/documentText';
import { equalDocumentText, readDocumentText, type DocumentText } from '../../../src/foundation/documentSnapshot';

export type DocumentSessionNotice =
  | 'change-rejected'
  | 'save-failed'
  | 'save-unconfirmed'
  | 'save-rejected'
  | 'save-mismatch'
  | 'save-read-failed'
  | 'stale-revision'
  | 'external-conflict'
  | 'resync-failed'
  | 'reload-from-disk-failed';

type RemoteDocumentSessionAction = Extract<
  DocumentSessionAction,
  { readonly type: 'saveDocument' | 'requestRevision' }
>;

export type DocumentSessionActionAdapter = {
  execute(actions: readonly DocumentSessionAction[]): Promise<
    readonly DocumentPresentationCompletion[]
  >;
  retryPresentation(): Promise<boolean>;
  resendDraftRecovery(): void;
  preserveDraft(action: Extract<DocumentSessionAction, { readonly type: 'rememberDraft' }>): void;
  preserveLatestDraft(): void;
};

export type DocumentSessionActionAdapterDependencies = {
  readonly pageId: string;
  /** Reads the sole coordinator's accepted target; a null recovery clear has no text of its own. */
  readonly readCurrentText: () => DocumentText;
  readonly postMessage: (message: ApplyChangesMessage | DraftRecoveryMessage) => void;
  readonly presentText: (
    text: string,
    source: DocumentPresentationSource
  ) => boolean | void | Promise<boolean | void>;
  readonly executeRemote: (action: RemoteDocumentSessionAction) => Promise<DocumentSessionInput>;
  readonly handleInput: (input: DocumentSessionInput) => readonly DocumentSessionAction[];
  readonly showNotice: (notice: DocumentSessionNotice, detail?: string) => void;
  readonly clearNotice?: (kind: 'change' | 'save') => void;
};

const MAX_REVISION_REQUEST_ATTEMPTS = 2;
/**
 * Executes Application effects against Webview capabilities. The Adapter owns
 * only one bounded execution queue; Document Session state remains in the
 * Application coordinator supplied through handleInput.
 */
export function createDocumentSessionActionAdapter(
  dependencies: DocumentSessionActionAdapterDependencies,
  initialDraft?: { version: number; text: DocumentText }
): DocumentSessionActionAdapter {
  let nextChangeId = 1;
  let failedPresentation: Extract<DocumentSessionAction, { readonly type: 'presentText' }> | null = null;
  // Compression checkpoints only. Draft truth and receipt allocation remain in
  // the coordinator; null recovery clears retain the last text checkpoint.
  let recoveryCheckpoint: { text: DocumentText; receiptVersion: number; initialVersion?: number } | null =
    initialDraft ? { text: initialDraft.text, receiptVersion: 0, initialVersion: initialDraft.version } : null;
  let latestRecovery: Extract<DocumentSessionAction, { readonly type: 'rememberDraft' }> | null = null;
  const postRecovery = (
    action: NonNullable<typeof latestRecovery>, forceSnapshot = false, terminal = false
  ): void => {
    let message: DraftRecoveryMessage | undefined;
    if (action.text !== null && action.baseVersion === undefined) {
      throw new Error('Draft recovery candidate is missing its Host base revision');
    }
    if (!forceSnapshot && !terminal && action.text !== null && action.conflictBaseText === undefined
      && action.text.length >= 262_144 && recoveryCheckpoint
      && (recoveryCheckpoint.initialVersion === undefined || action.baseVersion === recoveryCheckpoint.initialVersion)) {
      const changes = action.edit && equalDocumentText(recoveryCheckpoint.text, action.edit.before)
        ? action.edit.changes
        : equalDocumentText(recoveryCheckpoint.text, action.text) ? []
        : [createDocumentTextReplacement(readDocumentText(recoveryCheckpoint.text), readDocumentText(action.text))];
      if (changes.reduce((size, change) => size + change.insert.length + 96, 128) < action.text.length) {
        message = {
          type: 'draftPatched',
          pageId: dependencies.pageId,
          baseVersion: action.baseVersion!,
          ...(changes.length <= 1 ? { change: changes[0] ?? { from: 0, to: 0, insert: '' } } : { changes }),
          baseReceiptVersion: recoveryCheckpoint.receiptVersion,
          receiptVersion: action.receiptVersion
        };
      }
    }
    if (message === undefined) {
      message = action.text === null
        ? { type: 'draftChanged', pageId: dependencies.pageId, text: null, receiptVersion: action.receiptVersion }
        : {
            type: 'draftChanged',
            pageId: dependencies.pageId,
            text: readDocumentText(action.text),
            baseVersion: action.baseVersion!,
            ...(action.conflictBaseText !== undefined ? { conflictBaseText: readDocumentText(action.conflictBaseText) } : {}),
            ...(terminal ? { terminal: true as const } : {}),
            receiptVersion: action.receiptVersion
          };
    }
    if (action.text !== null) recoveryCheckpoint = { text: action.text, receiptVersion: action.receiptVersion };
    latestRecovery = action;
    dependencies.postMessage(message);
  };
  const present = async (
    action: Extract<DocumentSessionAction, { readonly type: 'presentText' }>
  ): Promise<boolean> => {
    const succeeded = await dependencies.presentText(action.text, action.source) !== false;
    // A disk reload also requires a Host receipt; retry that complete operation instead.
    failedPresentation = succeeded || action.source === 'disk-reload' ? null : action;
    return succeeded;
  };
  return {
    preserveDraft(action) {
      postRecovery(action, true, true);
    },
    preserveLatestDraft() {
      if (latestRecovery) postRecovery(latestRecovery, true, true);
    },
    resendDraftRecovery() {
      if (latestRecovery) postRecovery(latestRecovery, true);
    },
    async retryPresentation() {
      return failedPresentation ? present(failedPresentation) : false;
    },
    async execute(actions) {
      const queue = Array.from(actions);
      let revisionRequestAttempts = 0;
      const completions: DocumentPresentationCompletion[] = [];

      while (queue.length > 0) {
        const action = queue.shift();
        if (!action) continue;

        if (action.type === 'rememberDraft') {
          // Committing pending native history can enqueue recovery cleanup for
          // this same presentation. Only a different local target supersedes
          // the failed operation; keep the existing manual retry otherwise.
          // A null receipt clears recovery, not the coordinator's accepted text.
          if (failedPresentation && !equalDocumentText(
            action.text ?? dependencies.readCurrentText(), failedPresentation.text
          )) failedPresentation = null;
          postRecovery(action);
          if (action.text === null) dependencies.clearNotice?.('change');
          continue;
        }
        if (action.type === 'applyTextChange') {
          dependencies.postMessage({
            type: 'applyChanges',
            requestId: `${dependencies.pageId}:${nextChangeId++}`,
            baseVersion: action.baseVersion,
            changes: Array.from(action.changes)
          });
          continue;
        }
        if (action.type === 'presentText') {
          if (await present(action) && action.onPresented) {
            completions.push(action.onPresented);
          }
          continue;
        }
        if (action.type === 'showChangeRejected') {
          dependencies.showNotice('change-rejected');
          continue;
        }
        if (action.type === 'showSaveFailure') {
          dependencies.showNotice(action.reason === 'timeout' ? 'save-unconfirmed'
            : action.reason ?? 'save-failed', action.message);
          continue;
        }
        if (action.type === 'showExternalConflict') {
          dependencies.showNotice('external-conflict');
          continue;
        }
        if (action.type === 'requestRevision'
          && revisionRequestAttempts >= MAX_REVISION_REQUEST_ATTEMPTS) {
          dependencies.handleInput({ type: 'resyncFailed' });
          dependencies.showNotice('resync-failed');
          continue;
        }

        if (action.type === 'requestRevision') {
          revisionRequestAttempts += 1;
        }
        const input = await dependencies.executeRemote(action);
        const nextActions = dependencies.handleInput(input.type === 'hostRevisionChanged'
          ? { ...input, confirmed: true } : input);
        if (input.type === 'hostSaveSucceeded') dependencies.clearNotice?.('save');
        if (input.type === 'hostRevisionRequestFailed') {
          if (revisionRequestAttempts < MAX_REVISION_REQUEST_ATTEMPTS) {
            queue.unshift(action);
          } else {
            dependencies.handleInput({ type: 'resyncFailed' });
            dependencies.showNotice('resync-failed');
          }
          continue;
        }
        queue.unshift(...nextActions);
      }
      return completions;
    }
  };
}
