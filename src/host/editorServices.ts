import { checkDocument, type DocumentScanner } from '../application/documentCheck';
import { documentCheckTimeoutMs } from '../foundation/documentIssues';
import { currentMarkdownHeadings } from '../application/markdownHeadings';
import { candidateTextMatch } from '../foundation/candidateText';
import * as vscode from 'vscode';
import * as os from 'node:os';
import { organizeAttachmentsTimeoutMs, type AttachmentOrganization, type AttachmentDecision, type ReviewAttachments, type EditorServiceMessage, type MarkdownlintRequest, type EditorServiceRequest,
  type EditorServiceResponse, type EditorServiceValue, type LinkCandidate } from '../protocol/editorServices';
import { markdownPathTarget, resolveMarkdownReference } from './markdownPathTargets';
import { citationCandidates } from './citationCandidates';
import { applyCodeAction, codeActionCandidates } from './codeActions';
import { resolveWikiResource, wikiLinkCandidates, wikiPathDirectory } from './wikiResources';

async function pathCandidates(query: string, document: vscode.Uri, wiki: boolean): Promise<LinkCandidate[]> {
  const normalized = query.replaceAll('\\', '/'), slash = normalized.lastIndexOf('/');
  let parent = normalized.slice(0, slash + 1), name = normalized.slice(slash + 1);
  try { parent = decodeURIComponent(parent); } catch { /* Partial escapes stay literal. */ }
  try { name = decodeURIComponent(name); } catch { /* Partial escapes stay literal. */ }
  const directory = wiki ? await wikiPathDirectory(parent || '.', document) : markdownPathTarget(parent || '.', document);
  const ignored = new Set(['.git', 'node_modules', 'dist', '.cache', '.obsidian']);
  const rows = (await vscode.workspace.fs.readDirectory(directory)).flatMap(([filename, type]) => {
    if (filename.length > 1000 || ignored.has(filename) || wiki && /[\r\n|#]|\[\[|\]\]/.test(filename)) return [];
    const match = candidateTextMatch(filename, name);
    if (!match) return [];
    const folder = Boolean(type & vscode.FileType.Directory);
    return [{ filename, folder, rank: match.rank }];
  }).sort((a, b) => Number(b.folder) - Number(a.folder) || a.rank - b.rank || (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0));
  return rows.slice(0, 50).map(row => ({ label: row.filename + (row.folder ? '/' : ''), insert: row.filename + (row.folder ? '/' : ''),
    detail: vscode.workspace.asRelativePath(vscode.Uri.joinPath(directory, row.filename), false).slice(0, 1000), kind: row.folder ? 'directory' : 'file' }));
}

async function headingCandidates(target: string, query: string, document: vscode.Uri, wiki: boolean): Promise<LinkCandidate[]> {
  const uri = wiki ? (await resolveWikiResource(target, document)).uri : await resolveMarkdownReference(target, document);
  if (!uri) return [];
  const open = vscode.workspace.textDocuments?.find(document => document.uri.toString() === uri.toString());
  if (!open && (await vscode.workspace.fs.stat(uri)).size > 2_000_000) return [];
  const text = open?.getText() ?? Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
  if (Buffer.byteLength(text) > 2_000_000) return [];
  return currentMarkdownHeadings(text).filter(heading => heading.text.length <= 1000 && heading.anchor.length <= 1000 && candidateTextMatch(heading.text, query))
    .slice(0, 50).map(heading => ({ label: heading.text, insert: heading.anchor, anchor: heading.anchor, detail: vscode.workspace.asRelativePath(uri, false).slice(0, 1000) }));
}

/** Each Webview page owns its outstanding checks. A late cancellation must not affect the next page. */
export function createEditorServiceSession(documentUri: vscode.Uri, scan?: DocumentScanner,
  organize?: (text: string, signal: AbortSignal, review: ReviewAttachments) => Promise<AttachmentOrganization>,
  postReview?: (message: EditorServiceResponse) => Promise<boolean>,
  markdownlint?: { handle(request: MarkdownlintRequest): Promise<void>; cancel(): void }) {
  const checks = new Map<string, AbortController>();
  type Work = { id: string; controller: AbortController; answer?: (decision: AttachmentDecision) => void };
  let organization: Work | undefined;
  const recent = new Set<string>();
  return {
    async handle(request: EditorServiceMessage, imageExists: (target: string) => Promise<boolean>): Promise<EditorServiceResponse | null> {
      if (request.action === 'markdownlint' || request.action === 'cancelMarkdownlint' || request.action === 'configureDocumentCheck' || request.action === 'inspectLintConfig') {
        await markdownlint?.handle(request);
        return null;
      }
      const id = request.requestId;
      if (request.action === 'reviewAttachments') {
        if (organization?.id === id) organization.answer?.(request.decision);
        return null;
      }
      if (request.action === 'cancelOrganizeAttachments') {
        if (organization?.id === id) organization.controller.abort();
        return null;
      }
      if (request.action === 'cancelDocumentCheck') {
        checks.get(id)?.abort();
        checks.delete(id);
        return null;
      }
      if (request.action === 'organizeAttachments') {
        if (recent.has(id)) return null;
        recent.add(id);
        if (recent.size > 64) recent.delete(recent.values().next().value!);
        if ((organization && !organization.controller.signal.aborted) || !organize) return { type: 'editorServiceResult', requestId: id,
          result: { ok: false, error: { code: 'operation-failed', message: 'Attachment organization unavailable' } } };
        const controller = new AbortController();
        const work: Work = organization = { id, controller };
        const review: ReviewAttachments = preview => new Promise(resolve => {
          if (controller.signal.aborted || !postReview) return resolve(undefined);
          const close = (decision?: AttachmentDecision) => {
            if (work.answer !== answer) return;
            controller.signal.removeEventListener('abort', abort);
            work.answer = undefined;
            resolve(decision);
          };
          const abort = () => close();
          controller.signal.addEventListener('abort', abort, { once: true });
          const answer = (decision: AttachmentDecision) => { if (decision.revision === preview.revision) close(decision); };
          work.answer = answer;
          void postReview({ type: 'editorServiceResult', requestId: id,
            result: { ok: true, value: { attachmentReview: preview } } }).then(sent => {
            if (!sent) abort();
          }, abort);
        });
        const timer = setTimeout(() => controller.abort(), organizeAttachmentsTimeoutMs);
        try {
          const value = await organize(request.text, controller.signal, review);
          return controller.signal.aborted ? null : { type: 'editorServiceResult', requestId: id, result: { ok: true, value } };
        } catch (error) {
          return controller.signal.aborted ? null : { type: 'editorServiceResult', requestId: id,
            result: { ok: false, error: { code: 'operation-failed', message: String(error).slice(0, 1800) || 'Attachment operation failed' } } };
        } finally {
          clearTimeout(timer);
          if (organization?.controller === controller) organization = undefined;
        }
      }
      if (request.action !== 'checkDocument') return runEditorService(request, documentUri);
      checks.get(id)?.abort();
      const check = new AbortController();
      checks.set(id, check);
      const timer = setTimeout(() => check.abort(), documentCheckTimeoutMs);
      try {
        const result = await runEditorService(request, documentUri, imageExists, { scan, signal: check.signal });
        return check.signal.aborted ? null : result;
      } finally {
        clearTimeout(timer);
        if (checks.get(id) === check) checks.delete(id);
      }
    },
    close() {
      markdownlint?.cancel();
      organization?.controller.abort();
      organization = undefined;
      for (const check of checks.values()) check.abort();
      checks.clear();
    }
  };
}

export async function runEditorService(request: Exclude<EditorServiceRequest, { action: 'organizeAttachments' }>, documentUri: vscode.Uri,
  imageExists?: (target: string) => Promise<boolean>,
  options?: { scan?: DocumentScanner; signal?: AbortSignal }): Promise<EditorServiceResponse> {
  try {
    let value: EditorServiceValue;
    if (request.action === 'checkDocument') {
      value = { issues: await checkDocument(request.text, request.writing, async ref => {
        let decoded = ref.target;
        try { decoded = decodeURIComponent(decoded); } catch { /* Treat unescaped percent as literal. */ }
        if (/^(?:file:\/\/[^/]|[\\/]{2})/i.test(decoded)) return undefined;
        if (ref.syntax === 'wiki') return !!(await resolveWikiResource(ref.target, documentUri)).uri;
        if (ref.image && imageExists) return imageExists(ref.target);
        return !!await resolveMarkdownReference(ref.target, documentUri);
      }, options) };
    } else if (request.action === 'readClipboard') {
      const text = await vscode.env.clipboard.readText();
      if (text.length > 5_000_000) throw new Error('Clipboard text is too large');
      value = { text };
    } else if (request.action === 'writeClipboard') {
      await vscode.env.clipboard.writeText(request.text); value = { text: '' };
    } else if (request.action === 'environment') {
      value = { environment: { appName: vscode.env.appName, appVersion: vscode.version,
        system: process.platform === 'win32' ? `${os.version()} (${os.release()})` : `${os.type()} ${os.release()}`,
        architecture: os.arch(), remoteName: vscode.env.remoteName ?? '' } };
    } else if (request.action === 'codeActions') {
      value = { codeActions: await codeActionCandidates(documentUri, request.from, request.to, request.text) };
    } else if (request.action === 'applyCodeAction') {
      await applyCodeAction(documentUri, request.id); value = { text: '' };
    } else {
      const lookup = request.kind === 'documents' ? wikiLinkCandidates(request.query, documentUri)
        : request.kind === 'citations' ? citationCandidates(request.query, documentUri)
        : request.kind === 'paths' ? pathCandidates(request.query, documentUri, request.wiki === true)
        : headingCandidates(request.target, request.query, documentUri, request.wiki === true);
      let timer: ReturnType<typeof setTimeout>;
      try {
        value = { candidates: await Promise.race([lookup, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Link lookup timed out')), 4000); })]) };
      } finally { clearTimeout(timer!); }
    }
    return { type: 'editorServiceResult', requestId: request.requestId, result: { ok: true, value } };
  } catch (error) {
    return { type: 'editorServiceResult', requestId: request.requestId, result: { ok: false, error: { code: 'operation-failed', message: error instanceof Error ? error.message : 'Editor operation failed' } } };
  }
}
