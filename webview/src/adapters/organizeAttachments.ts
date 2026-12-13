import { FolderInput } from 'lucide';
import { maxCheckCharacters } from '../../../src/foundation/documentIssues';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import type { AttachmentEdit, EditorServiceValue } from '../../../src/protocol/editorServices';
import type { QuickAction } from './quickActions';

export function createAttachmentOrganizer(options: {
  language(): UiLanguage;
  prepare(): { text: string; apply(edits: readonly AttachmentEdit[]): boolean } | null;
  editing(): boolean;
  request(text: string, signal: AbortSignal): Promise<EditorServiceValue | null>;
  notice(title: string, message: string, kind: 'info' | 'warning'): void;
}) {
  const titles = ['整理文档附件', 'Organize attachments'] as const;
  const t = (zh: string, en: string) => options.language() === 'zh-CN' ? zh : en;
  let active: AbortController | undefined;
  const warn = (message: string) => options.notice(t(...titles), message, 'warning');
  const action: QuickAction = {
    icon: FolderInput, titles,
    keywords: ['整理图片', '收集资源', '整理附件', '相对路径', 'copy images', 'collect resources', 'relative paths'],
    async run() {
      if (active || !options.editing()) return;
      const snapshot = options.prepare();
      if (!snapshot) return warn(t('请先完成输入并确认文档可编辑。', 'Finish typing and make sure the document is editable.'));
      if (snapshot.text.length > maxCheckCharacters) return warn(t('暂不支持超过 200 万字符的文档。', 'Documents over 2 million characters are not supported.'));
      const controller = active = new AbortController();
      try {
        const result = await options.request(snapshot.text, controller.signal);
        if (controller.signal.aborted) return;
        if (!result || !('attachmentEdits' in result)) {
          return warn(t('未收到整理结果。请先检查目标目录，原链接未修改。', 'No result received. Check the destination folder. Links were not changed.'));
        }
        const { attachmentEdits, warning } = result;
        active = undefined;
        if (attachmentEdits.length && (!options.editing() || !snapshot.apply(attachmentEdits))) {
          return warn(t('文档已变化，未改写链接。已复制的文件保留在目标目录。', 'Document changed. Links were not updated. Copies remain in the destination.'));
        }
        if (warning) warn(warning);
        else if (attachmentEdits.length) options.notice(t(...titles), t(
          '已更新 ' + attachmentEdits.length + ' 处引用。可一次撤销，已复制的文件会保留。',
          'Updated ' + attachmentEdits.length + ' references. Undo restores the links and keeps the copies.'), 'info');
      } finally {
        if (active === controller) active = undefined;
      }
    }
  };
  return { action, cancel: () => active?.abort() };
}
