import { FolderInput } from 'lucide';
import { maxCheckCharacters } from '../../../src/foundation/documentIssues';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import type { AttachmentEdit, EditorServiceValue } from '../../../src/protocol/editorServices';
import { createReviewDialog } from './reviewDialog';
import { createAttachmentReview, showAttachmentResult } from './attachmentReview';
import type { ShowAttachmentReview } from './editorServicesTransport';
import type { QuickAction } from './quickActions';

export function createAttachmentOrganizer(options: {
  language(): UiLanguage;
  prepare(): { text: string; apply(edits: readonly AttachmentEdit[]): boolean } | null;
  editing(): boolean;
  focusEditor(): void;
  request(text: string, signal: AbortSignal, review: ShowAttachmentReview): Promise<EditorServiceValue | null>;
  registerInput(input: HTMLInputElement): () => void;
}) {
  const titles = ['整理文档附件', 'Organize attachments'] as const;
  const t = (zh: string, en: string) => options.language() === 'zh-CN' ? zh : en;
  let active: AbortController | undefined;
  let applying = false;
  const action: QuickAction = {
    icon: FolderInput, titles,
    keywords: ['整理图片', '收集资源', '整理附件', '相对路径', 'copy images', 'collect resources', 'relative paths'],
    async run() {
      if (active || !options.editing()) return;
      const controller = active = new AbortController();
      const cancel = () => controller.abort();
      let dialog: ReturnType<typeof createAttachmentReview> | undefined;
      let fallback: ReturnType<typeof createReviewDialog> | undefined;
      const show = (updated: number, warning?: string) => {
        const modal = dialog?.modal ?? (fallback = createReviewDialog('meo-attachment-review', FolderInput,
          t(...titles), t('关闭', 'Close'), cancel));
        return showAttachmentResult(modal, t, controller.signal, updated, warning);
      };
      try {
        const snapshot = options.prepare();
        if (!snapshot) return await show(0, t('请先完成输入并确认文档可编辑。', 'Finish typing and make sure the document is editable.'));
        if (snapshot.text.length > maxCheckCharacters) return await show(0, t('暂不支持超过 200 万字符的文档。', 'Documents over 2 million characters are not supported.'));
        const result = await options.request(snapshot.text, controller.signal, (preview, reply) => {
          if (controller.signal.aborted) return;
          dialog ??= createAttachmentReview(preview, snapshot.text.length, t, cancel, options.registerInput);
          dialog.update(preview, reply);
        });
        if (controller.signal.aborted) return;
        if (!result || !('attachmentEdits' in result)) {
          return await show(0, t('未收到整理结果。请先检查目标目录，原链接未修改。', 'No result received. Check the destination folder. Links were not changed.'));
        }
        const { attachmentEdits, warning } = result;
        if (attachmentEdits.length) {
          // Applying our own transaction also calls the local edit listener.
          applying = true;
          let applied: boolean;
          try { applied = options.editing() && snapshot.apply(attachmentEdits); }
          finally { applying = false; }
          if (!applied) return await show(0, t('文档已变化，未改写链接。已复制的文件保留在目标目录。',
            'Document changed. Links were not updated. Copies remain in the destination.'));
        }
        await show(attachmentEdits.length, warning);
      } finally {
        dialog?.dispose();
        fallback?.dispose();
        if (active === controller) active = undefined;
        if ((dialog || fallback) && options.editing() && !document.querySelector('dialog[open]')) options.focusEditor();
      }
    }
  };
  return { action, cancel: () => { if (!applying) active?.abort(); } };
}
