import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchTestBrowser } from './browser-test-helpers';

const repoRoot = path.resolve(import.meta.dir, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meo-table-command-production-'));

const editorSource = fs.readFileSync(path.join(repoRoot, 'webview', 'src', 'editor.ts'), 'utf8');
const tablesSource = fs.readFileSync(path.join(repoRoot, 'webview', 'src', 'helpers', 'tables.ts'), 'utf8');
assert.equal((editorSource.match(/createTableCommandApplication\(/g) ?? []).length, 1);
assert.equal((editorSource.match(/createTableCommandRuntime\(/g) ?? []).length, 1);
assert.equal((editorSource.match(/createCodeMirrorTableCommandEffectAdapter\(/g) ?? []).length, 1);
assert.equal((editorSource.match(/createTableCommandTargetRegistry\(/g) ?? []).length, 1);
assert.equal(tablesSource.includes('createTableCommandApplication'), false);
assert.equal(tablesSource.includes('createTableCommandRuntime'), false);
assert.equal(tablesSource.includes('createCodeMirrorTableCommandEffectAdapter'), false);
assert.equal(tablesSource.includes('createTableCommandTargetRegistry'), false);
for (const legacy of [
  'commitMatrix(',
  'markHeaderAlignmentOverride(',
  'view.dispatch({ changes, effects: insertedRowEffect })',
  'view.dispatch({ changes, effects: deletionEffects })',
  'insertRowAboveTarget(',
  'insertRowBelowTarget(',
  'deleteTargetRow(',
  'insertColumnLeftTarget(',
  'insertColumnRightTarget(',
  'deleteTargetColumn(',
  'sortByColumn(',
  'setColumnAlignment(',
  'applyCurrentSort('
]) {
  assert.equal(tablesSource.includes(legacy), false, `Legacy table command path returned: ${legacy}`);
}
async function main() {
  const build = await Bun.build({
    entrypoints: [path.join(repoRoot, 'scripts', 'test-table-stability-entry.ts')],
    outdir: tempDir,
    target: 'browser',
    format: 'iife',
    naming: 'bundle.js'
  });
  if (!build.success) throw new Error(build.logs.map(String).join('\n'));

  const browser = await launchTestBrowser();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1000, height: 700 });
    await page.setContent('<!doctype html><div id="app"></div>');
    await page.addStyleTag({ path: path.join(repoRoot, 'webview', 'src', 'styles.css') });
    await page.addScriptTag({ path: path.join(tempDir, 'bundle.js') });

    const sameHeaderTable = (rows: string[]) => ['| Name | Value |', '| --- | --- |', ...rows].join('\n');
    const upperRows = ['| upper-one | one |', '| upper-two | two |', '| upper-three | three |'];
    const lowerTable = sameHeaderTable(['| lower-one | four |', '| lower-two | five |']);
    const betweenTables = '\n\n### Next table\n\n';
    const twoTables = sameHeaderTable(upperRows) + betweenTables + lowerTable;
    for (const large of [false, true]) {
      for (const { row, cell } of [{ row: 1, cell: 'upper-one' }, { row: 3, cell: 'upper-three' }]) {
        const padding = large ? '\n\n' + 'Plain paragraph\n'.repeat(8100) : '';
        await page.evaluate((text) => {
          (window as any).__sameHeaderEditor = (window as any).TableStabilityHarness.createEditor({
            parent: document.getElementById('app'), text, initialMode: 'live', onApplyChanges() {}
          });
        }, twoTables + padding);
        const shell = '.meo-md-html-table-shell';
        try {
          await page.waitForFunction((shell, large) => document.querySelectorAll(shell).length === 2 &&
            (window as any).TableStabilityHarness.usesLargeDocumentDerivedWorkBudget((window as any).__sameHeaderEditor.view.state) === large,
          {}, shell, large);
          const point = await page.$$eval(shell, (shells, row) => {
            const preview = shells[0].querySelector(`tbody tr:nth-child(${row}) td:first-child .meo-md-html-table-cell-preview`)!;
            const text = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT).nextNode()!;
            const range = document.createRange();
            range.setStart(text, 1);
            range.setEnd(text, 2);
            const box = range.getBoundingClientRect();
            return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
          }, row);
          await page.mouse.click(point.x, point.y);
          assert.equal(await page.evaluate(() => (document.activeElement as HTMLTextAreaElement).value), cell);
          const [trigger] = await page.$$(`${shell} .meo-md-html-table-context-trigger`);
          await trigger.click();
          const [button] = await page.$$<HTMLButtonElement>(`${shell} button[data-command="delete-row"]`);
          assert.equal(await button.evaluate(button => !button.closest('[hidden]') && !button.disabled), true);
          await button.click();
          const expected = sameHeaderTable(upperRows.filter((_row, index) => index !== row - 1)) + betweenTables + lowerTable + padding;
          const result = await page.evaluate(async () => {
            const editor = (window as any).__sameHeaderEditor;
            for (let frame = 0; frame < 4; frame++) await new Promise(requestAnimationFrame);
            return editor.getText();
          });
          assert.equal(result, expected, `${large ? 'optimized' : 'ordinary'}: deleting upper row ${row} must leave the lower table intact`);
          await page.waitForFunction(shell => {
            const upper = document.querySelector(shell);
            return document.activeElement instanceof HTMLTextAreaElement && upper?.contains(document.activeElement) &&
              ![...document.querySelectorAll(shell)].slice(1).some(table => table.querySelector('.is-editing'));
          }, {}, shell);
          assert.equal(await page.evaluate(async () => {
            const editor = (window as any).__sameHeaderEditor;
            await editor.undo();
            return editor.getText();
          }), twoTables + padding, 'undo restores only the upper table');
          assert.equal(await page.evaluate(async () => {
            const editor = (window as any).__sameHeaderEditor;
            await editor.redo();
            return editor.getText();
          }), expected, 'redo deletes only the original upper row');
        } finally {
          await page.evaluate(() => (window as any).__sameHeaderEditor.destroy());
        }
      }
    }

    const sourceCommandResult = await page.evaluate(async ({ text, replacement }) => {
      const editor = (window as any).TableStabilityHarness.createEditor({
        parent: document.getElementById('app'), text, initialMode: 'source', onApplyChanges() {}
      });
      const select = (cell: string) => editor.view.dispatch({ selection: { anchor: text.indexOf(cell) + 2 } });
      const requestDelete = () => {
        select('Name');
        assertShortcut('rowAbove');
        select('upper-one');
        assertShortcut('rowDelete');
      };
      const assertShortcut = (command: string) => {
        if (!editor.executeCommand(command)) throw new Error(`Source shortcut was not accepted: ${command}`);
      };
      try {
        requestDelete();
        select('upper-three');
        await new Promise(requestAnimationFrame);
        const deleted = editor.getText();
        const caretLine = editor.view.state.doc.lineAt(editor.view.state.selection.main.head).text;
        editor.setText(text);
        requestDelete();
        // Replace the original upper table through the editor while deletion is
        // queued. A different table now occupies exactly the same source range.
        editor.view.dispatch({ changes: { from: 0, to: text.length, insert: replacement },
          selection: { anchor: replacement.indexOf('lower-one') + 2 } });
        await new Promise(requestAnimationFrame);
        return { deleted, caretLine, afterReplacement: editor.getText() };
      } finally {
        editor.destroy();
      }
    }, { text: twoTables, replacement: lowerTable });
    assert.deepEqual(sourceCommandResult, {
      deleted: sameHeaderTable(upperRows.slice(1)) + betweenTables + lowerTable,
      caretLine: upperRows[2],
      afterReplacement: lowerTable
    }, 'queued Source shortcut uses the row at request time');

    const result = await page.evaluate(async () => {
      const harness = (window as any).TableStabilityHarness;
      const app = document.getElementById('app')!;
      const waitUntil = async (predicate: () => boolean, label: string) => {
        if (predicate()) return;
        await new Promise<void>((resolve, reject) => {
          const observer = new MutationObserver(check);
          const timeout = window.setTimeout(() => finish(() => reject(new Error(`Timed out waiting for ${label}`))), 5_000);
          const finish = (complete: () => void) => {
            observer.disconnect();
            document.removeEventListener('focusin', check, true);
            document.removeEventListener('scroll', check, true);
            window.clearTimeout(timeout);
            complete();
          };
          function check() {
            if (predicate()) finish(resolve);
          }
          observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
          document.addEventListener('focusin', check, true);
          document.addEventListener('scroll', check, true);
          queueMicrotask(check);
        });
      };
      const pointer = (button: HTMLButtonElement) => {
        button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
        button.dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true, cancelable: true }));
        return button.dispatchEvent(new MouseEvent('click', { button: 0, bubbles: true, cancelable: true }));
      };
      const activateInput = (input: HTMLTextAreaElement, pointerId = 1) => {
        const rect = input.closest('td')!.getBoundingClientRect();
        const options = { button: 0, bubbles: true, cancelable: true, pointerId,
          clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
        input.dispatchEvent(new PointerEvent('pointerdown', options));
        input.dispatchEvent(new PointerEvent('pointerup', options));
      };
      const editor = harness.createEditor({
        parent: app,
        text: [
          '| A | B |',
          '| --- | --- |',
          '| one | 2 |',
          '| two | 1 |',
          '',
          '| C | D |',
          '| --- | --- |',
          '| x | y |'
        ].join('\n'),
        initialMode: 'live',
        onApplyChanges() {}
      });
      await waitUntil(() => document.querySelectorAll('.meo-md-html-table-shell').length === 2, 'two production tables');

      const original = editor.view.state.doc.toString();
      const firstInput = document.querySelector<HTMLTextAreaElement>(
        '.meo-md-html-table-shell:first-of-type tbody textarea'
      )!;
      firstInput.focus();
      firstInput.select();
      document.execCommand('insertText', false, 'edited');
      const contextLayout = (() => {
        const shell = firstInput.closest<HTMLElement>('.meo-md-html-table-shell')!;
        const trigger = shell.querySelector<HTMLButtonElement>('.meo-md-html-table-context-trigger')!;
        const menu = shell.querySelector<HTMLElement>('.meo-md-html-table-context-menu')!;
        const heightBefore = shell.getBoundingClientRect().height;
        const triggerVisibleBeforeOpen = getComputedStyle(trigger).visibility;
        pointer(trigger);
        const button = menu.querySelector<HTMLButtonElement>('.meo-md-html-table-context-btn[data-command]')!;
        const edgeButtons = Array.from(menu.querySelectorAll<HTMLButtonElement>(
          '[data-context-page="structure"] .meo-md-html-table-context-collapse, [data-context-page="structure"] .meo-md-html-table-context-page-btn'
        ));
        const triggerRect = trigger.getBoundingClientRect();
        const shellRect = shell.getBoundingClientRect();
        const wrapRect = shell.querySelector<HTMLElement>('.meo-md-html-table-wrap')!.getBoundingClientRect();
        const result = {
          triggerVisibleBeforeOpen,
          triggerHiddenWhileOpen: getComputedStyle(trigger).visibility,
          triggerInsideViewport: triggerRect.left >= -0.5
            && triggerRect.right <= window.innerWidth + 0.5,
          triggerOutsideTable: triggerRect.right <= wrapRect.left + 0.5,
          tableUsesNormalContentLeft: Math.abs(wrapRect.left - shellRect.left) < 0.5,
          menuVisible: getComputedStyle(menu).display,
          heightBefore,
          heightAfter: shell.getBoundingClientRect().height,
          menuPosition: getComputedStyle(menu).position,
          buttonSize: [button.getBoundingClientRect().width, button.getBoundingClientRect().height],
          edgeButtonWidths: edgeButtons.map((edgeButton) => edgeButton.getBoundingClientRect().width),
          preferredColumnWidths: Array.from(
            shell.querySelectorAll<HTMLElement>('.meo-md-html-table:not(.meo-md-html-table-sticky-table) thead th'),
            (cell) => cell.getBoundingClientRect().width
          ),
          visibleText: menu.innerText.trim(),
          separatorCount: menu.querySelectorAll('[data-context-page="structure"] [role="separator"]').length,
          activePage: menu.dataset.activePage,
          commandOrder: Array.from(
            menu.querySelectorAll<HTMLButtonElement>('[data-context-page="structure"] .meo-md-html-table-context-btn[data-command]'),
            (item) => item.dataset.command
          )
        };
        pointer(trigger);
        return result;
      })();
      pointer(document.querySelector<HTMLButtonElement>('.meo-md-html-table-shell:first-of-type .meo-md-html-table-context-trigger')!);
      const insert = document.querySelector<HTMLButtonElement>(
        '.meo-md-html-table-shell:first-of-type button[data-tooltip="Insert row below"]'
      )!;
      const consumed = !pointer(insert);
      await waitUntil(() => editor.view.state.doc.toString().includes('edited'), 'atomic insert');
      await waitUntil(() => Boolean(document.querySelector(
        '.meo-md-html-table-shell:first-of-type.is-context-menu-open .meo-md-html-table-context-menu:not([hidden])'
      )), 'context menu restore after command');
      const menuOpenAfterAtomicInsert = true;
      const afterAtomicInsert = editor.view.state.doc.toString();
      const undoApplied = await editor.undo();
      await waitUntil(() => editor.view.state.doc.toString() === original, 'atomic undo');
      const afterAtomicUndo = editor.view.state.doc.toString();
      const redoApplied = await editor.redo();
      await waitUntil(() => editor.view.state.doc.toString() === afterAtomicInsert, 'atomic redo');
      const afterAtomicRedo = editor.view.state.doc.toString();

      const shells = Array.from(document.querySelectorAll<HTMLElement>('.meo-md-html-table-shell'));
      const contextButtons = Array.from(
        shells[0].querySelectorAll<HTMLButtonElement>('.meo-md-html-table-context-btn[data-command]')
      );
      const contextActions = contextButtons.map((button) => button.getAttribute('aria-label'));
      const sortingCapabilityCount = contextButtons.filter((button) => (
        /\b(?:sort|order|reorder)(?:ing|ed)?\b/i.test([
          button.getAttribute('aria-label'),
          button.dataset.tooltip,
          button.textContent,
          button.dataset.action,
          button.dataset.command
        ].filter(Boolean).join(' '))
      )).length;
      const secondInput = shells[1]?.querySelector<HTMLTextAreaElement>('tbody textarea');
      secondInput?.focus();
      pointer(shells[0].querySelector<HTMLButtonElement>('button[data-tooltip="Insert row below"]')!);
      pointer(shells[1].querySelector<HTMLButtonElement>('.meo-md-html-table-context-trigger')!);
      pointer(shells[1].querySelector<HTMLButtonElement>('.meo-md-html-table-context-next')!);
      pointer(shells[1].querySelector<HTMLButtonElement>('button[data-tooltip="Align selected column right"]')!);
      await waitUntil(() => /\| C\s+\| D\s+\|\n\| ---:\s+\| ---\s+\|/.test(editor.view.state.doc.toString()), 'multi-table queue');
      const afterRapidMultiTable = editor.view.state.doc.toString();
      const contextTriggerCount = document.querySelectorAll('.meo-md-html-table-context-trigger').length;
      const contextMenuCount = document.querySelectorAll('.meo-md-html-table-context-menu').length;
      const stickyToolbarBandCount = document.querySelectorAll('.meo-md-html-table-sticky-toolbar-band').length;
      const resizeHandleCount = document.querySelectorAll('.meo-md-html-table-column-resize-handle').length;
      const stickyCount = document.querySelectorAll('.meo-md-html-table-sticky-chrome').length;
      const detachedButton = shells[0].querySelector<HTMLButtonElement>('button[data-tooltip="Insert row below"]')!;
      editor.destroy();
      const detachedConsumed = !pointer(detachedButton);
      app.replaceChildren();

      const raceEditor = harness.createEditor({
        parent: app,
        text: ['| A | B |', '| --- | --- |', '| one | 1 |', '| two | 2 |'].join('\n'),
        initialMode: 'live',
        onApplyChanges() {}
      });
      await waitUntil(() => document.querySelectorAll('tbody textarea').length === 4, 'race table');
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Insert row below"]')!);
      const inputsAfterInsert = Array.from(document.querySelectorAll<HTMLTextAreaElement>('tbody textarea'));
      activateInput(inputsAfterInsert.find((input) => input.value === 'two')!);
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Delete row"]')!);
      activateInput(inputsAfterInsert.find((input) => input.value === 'one')!);
      await waitUntil(() => !raceEditor.view.state.doc.toString().includes('| two | 2 |'), 'queued coordinate command');
      const afterQueuedCoordinateChange = raceEditor.view.state.doc.toString();

      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Insert row below"]')!);
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Delete column"]')!);
      const externalText = ['| A | B |', '| --- | --- |', '| external | stable |'].join('\n');
      raceEditor.setText(externalText);
      await waitUntil(() => raceEditor.view.state.doc.toString() === externalText, 'external presentation');
      const afterExternalPresentation = raceEditor.view.state.doc.toString();
      raceEditor.destroy();

      const selectCells = (first: Element, last: Element, pointerId: number) => {
        const firstRect = first.getBoundingClientRect();
        const lastRect = last.getBoundingClientRect();
        first.dispatchEvent(new PointerEvent('pointerdown', {
          button: 0, bubbles: true, cancelable: true, pointerId,
          clientX: firstRect.left + firstRect.width / 2,
          clientY: firstRect.top + firstRect.height / 2
        }));
        last.dispatchEvent(new PointerEvent('pointermove', {
          button: 0, buttons: 1, bubbles: true, cancelable: true, pointerId,
          clientX: lastRect.left + lastRect.width / 2,
          clientY: lastRect.top + lastRect.height / 2
        }));
        last.dispatchEvent(new PointerEvent('pointerup', {
          button: 0, bubbles: true, cancelable: true, pointerId,
          clientX: lastRect.left + lastRect.width / 2,
          clientY: lastRect.top + lastRect.height / 2
        }));
      };

      app.replaceChildren();
      const rowGuardText = ['| A |', '| --- |', '| one |', '| two |'].join('\n');
      const rowGuardEditor = harness.createEditor({
        parent: app,
        text: rowGuardText,
        initialMode: 'live',
        onApplyChanges() {}
      });
      await waitUntil(() => document.querySelectorAll('.meo-md-html-table tbody .meo-md-html-table-cell-preview').length === 2, 'row guard table');
      const rowPreviews = Array.from(document.querySelectorAll('.meo-md-html-table tbody .meo-md-html-table-cell-preview'));
      selectCells(rowPreviews[0], rowPreviews[1], 91);
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Delete row"]')!);
      const afterFullRangeRowDelete = rowGuardEditor.view.state.doc.toString();
      rowGuardEditor.destroy();

      app.replaceChildren();
      const columnGuardText = ['| A | B |', '| --- | --- |', '| one | two |'].join('\n');
      const columnGuardEditor = harness.createEditor({
        parent: app,
        text: columnGuardText,
        initialMode: 'live',
        onApplyChanges() {}
      });
      await waitUntil(() => document.querySelectorAll('.meo-md-html-table tbody .meo-md-html-table-cell-preview').length === 2, 'column guard table');
      const columnPreviews = Array.from(document.querySelectorAll('.meo-md-html-table tbody .meo-md-html-table-cell-preview'));
      selectCells(columnPreviews[0], columnPreviews[1], 92);
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Delete column"]')!);
      const afterFullRangeColumnDelete = columnGuardEditor.view.state.doc.toString();
      columnGuardEditor.destroy();

      app.replaceChildren();
      const queuedGuardEditor = harness.createEditor({
        parent: app,
        text: rowGuardText,
        initialMode: 'live',
        onApplyChanges() {}
      });
      await waitUntil(() => document.querySelectorAll('tbody textarea').length === 2, 'queued guard table');
      activateInput(document.querySelector<HTMLTextAreaElement>('tbody textarea')!, 93);
      const queuedDelete = document.querySelector<HTMLButtonElement>('button[data-tooltip="Delete row"]')!;
      pointer(queuedDelete);
      pointer(queuedDelete);
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Align selected column left"]')!);
      await waitUntil(() => queuedGuardEditor.view.state.doc.toString().includes('| :--- |'), 'queued double-delete drain');
      const afterQueuedDoubleDelete = queuedGuardEditor.view.state.doc.toString();
      queuedGuardEditor.destroy();

      app.replaceChildren();
      const dispatchFailureText = ['| A |', '| --- |', '| original |'].join('\n');
      const retryAfterDispatchFailureEditor = harness.createEditor({
        parent: app,
        text: dispatchFailureText,
        initialMode: 'live',
        onApplyChanges() {}
      });
      await waitUntil(() => document.querySelectorAll('tbody textarea').length === 1, 'dispatch failure retry table');
      const retryInput = document.querySelector<HTMLTextAreaElement>('tbody textarea')!;
      retryInput.focus();
      retryInput.value = 'retry kept';
      retryInput.dispatchEvent(new Event('input', { bubbles: true }));
      const retryView = retryAfterDispatchFailureEditor.view;
      const retryDispatch = retryView.dispatch.bind(retryView);
      let retryDispatchFailed = false;
      (retryView as any).dispatch = (...transactions: any[]) => {
        // Pointer presentation also dispatches UI-only effects. Inject into
        // the command's document change, not an unrelated capture handler.
        if (!retryDispatchFailed && transactions.some(transaction => transaction.docChanged ?? Boolean(transaction.changes))) {
          retryDispatchFailed = true;
          throw new Error('expected production dispatch failure');
        }
        return retryDispatch(...transactions);
      };
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Insert row below"]')!);
      await Promise.resolve();
      await Promise.resolve();
      const afterFailedDispatch = retryView.state.doc.toString();
      const retainedAfterFailedDispatch = document.querySelector<HTMLTextAreaElement>('tbody textarea')?.value;
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Insert row below"]')!);
      await waitUntil(() => retryView.state.doc.toString().includes('retry kept'), 'dispatch failure command retry');
      const afterDispatchRetry = retryView.state.doc.toString();
      const retryHistory = retryAfterDispatchFailureEditor.getHistoryDepth();
      const retryUndo = await retryAfterDispatchFailureEditor.undo();
      await waitUntil(() => retryView.state.doc.toString() === dispatchFailureText, 'dispatch retry undo');
      const retryRedo = await retryAfterDispatchFailureEditor.redo();
      await waitUntil(() => retryView.state.doc.toString() === afterDispatchRetry, 'dispatch retry redo');
      retryAfterDispatchFailureEditor.destroy();

      app.replaceChildren();
      const blurAfterDispatchFailureEditor = harness.createEditor({
        parent: app,
        text: dispatchFailureText,
        initialMode: 'live',
        onApplyChanges() {}
      });
      await waitUntil(() => document.querySelectorAll('tbody textarea').length === 1, 'dispatch failure blur table');
      const blurInput = document.querySelector<HTMLTextAreaElement>('tbody textarea')!;
      blurInput.focus();
      blurInput.value = 'blur kept';
      blurInput.dispatchEvent(new Event('input', { bubbles: true }));
      const blurView = blurAfterDispatchFailureEditor.view;
      const blurDispatch = blurView.dispatch.bind(blurView);
      let blurDispatchFailed = false;
      (blurView as any).dispatch = (...transactions: any[]) => {
        if (!blurDispatchFailed && transactions.some(transaction => transaction.docChanged ?? Boolean(transaction.changes))) {
          blurDispatchFailed = true;
          throw new Error('expected production dispatch failure before blur');
        }
        return blurDispatch(...transactions);
      };
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Insert row below"]')!);
      await Promise.resolve();
      await Promise.resolve();
      blurInput.blur();
      await waitUntil(() => blurView.state.doc.toString().includes('blur kept'), 'dispatch failure blur recovery');
      const afterBlurRecovery = blurView.state.doc.toString();
      const blurHistory = blurAfterDispatchFailureEditor.getHistoryDepth();
      blurAfterDispatchFailureEditor.destroy();

      app.replaceChildren();
      const saveAfterDispatchFailureEditor = harness.createEditor({
        parent: app,
        text: dispatchFailureText,
        initialMode: 'live',
        onApplyChanges() {}
      });
      await waitUntil(() => document.querySelectorAll('tbody textarea').length === 1, 'dispatch failure save table');
      const saveInput = document.querySelector<HTMLTextAreaElement>('tbody textarea')!;
      saveInput.focus();
      saveInput.value = 'save kept';
      saveInput.dispatchEvent(new Event('input', { bubbles: true }));
      const saveView = saveAfterDispatchFailureEditor.view;
      const saveDispatch = saveView.dispatch.bind(saveView);
      let saveDispatchFailed = false;
      (saveView as any).dispatch = (...transactions: any[]) => {
        if (!saveDispatchFailed && transactions.some(transaction => transaction.docChanged ?? Boolean(transaction.changes))) {
          saveDispatchFailed = true;
          throw new Error('expected production dispatch failure before save');
        }
        return saveDispatch(...transactions);
      };
      pointer(document.querySelector<HTMLButtonElement>('button[data-tooltip="Align selected column right"]')!);
      await Promise.resolve();
      await Promise.resolve();
      const saveCommitted = saveAfterDispatchFailureEditor.commitTransientEdits();
      await waitUntil(() => saveView.state.doc.toString().includes('save kept'), 'dispatch failure save recovery');
      const afterSaveRecovery = saveView.state.doc.toString();
      const saveHistory = saveAfterDispatchFailureEditor.getHistoryDepth();
      const saveUndo = await saveAfterDispatchFailureEditor.undo();
      await waitUntil(() => saveView.state.doc.toString() === dispatchFailureText, 'save recovery undo');
      const saveRedo = await saveAfterDispatchFailureEditor.redo();
      await waitUntil(() => saveView.state.doc.toString() === afterSaveRecovery, 'save recovery redo');
      saveAfterDispatchFailureEditor.destroy();
      return {
        original,
        contextLayout,
        menuOpenAfterAtomicInsert,
        consumed,
        afterAtomicInsert,
        undoApplied,
        afterAtomicUndo,
        redoApplied,
        afterAtomicRedo,
        contextActions,
        sortingCapabilityCount,
        afterRapidMultiTable,
        contextTriggerCount,
        contextMenuCount,
        stickyToolbarBandCount,
        resizeHandleCount,
        stickyCount,
        detachedConsumed,
        afterQueuedCoordinateChange,
        externalText,
        afterExternalPresentation,
        rowGuardText,
        afterFullRangeRowDelete,
        columnGuardText,
        afterFullRangeColumnDelete,
        afterQueuedDoubleDelete,
        dispatchFailureText,
        retryDispatchFailed,
        blurDispatchFailed,
        saveDispatchFailed,
        afterFailedDispatch,
        retainedAfterFailedDispatch,
        afterDispatchRetry,
        retryHistory,
        retryUndo,
        retryRedo,
        afterBlurRecovery,
        blurHistory,
        saveCommitted,
        afterSaveRecovery,
        saveHistory,
        saveUndo,
        saveRedo
      };
    });

    assert.equal(result.consumed, true, 'Context-menu pointer command must be consumed synchronously');
    assert.equal(result.contextLayout.triggerVisibleBeforeOpen, 'visible');
    assert.equal(result.contextLayout.triggerHiddenWhileOpen, 'hidden');
    assert.equal(result.contextLayout.triggerInsideViewport, true, 'Context trigger must stay visible in the viewport');
    assert.equal(result.contextLayout.triggerOutsideTable, true, 'Context trigger must float over the gutter to the left of the table');
    assert.equal(result.contextLayout.tableUsesNormalContentLeft, true, 'Context trigger must not reserve table width');
    assert.notEqual(result.contextLayout.menuVisible, 'none');
    assert.equal(result.contextLayout.heightAfter, result.contextLayout.heightBefore, 'floating menu must not change table layout height');
    assert.equal(result.contextLayout.menuPosition, 'absolute');
    assert.equal(result.contextLayout.buttonSize[0], 28);
    assert.equal(result.contextLayout.buttonSize[1], 28);
    assert.ok(
      result.contextLayout.edgeButtonWidths.every((width) => width === 22),
      `close and paging controls must share the same compact width: ${JSON.stringify(result.contextLayout.edgeButtonWidths)}`
    );
    assert.ok(
      result.contextLayout.preferredColumnWidths.every((width) => width >= 89.5),
      `Columns with available space must keep the 90px preferred minimum: ${JSON.stringify(result.contextLayout.preferredColumnWidths)}`
    );
    assert.equal(result.contextLayout.visibleText, '');
    assert.equal(result.contextLayout.separatorCount, 4);
    assert.equal(result.contextLayout.activePage, 'structure');
    assert.deepEqual(result.contextLayout.commandOrder, [
      'insert-row-above', 'insert-row-below', 'delete-row',
      'insert-column-left', 'insert-column-right', 'delete-column', 'delete-table'
    ]);
    assert.equal(result.menuOpenAfterAtomicInsert, true, 'Context menu must remain open after a table command restores focus');
    assert.match(result.afterAtomicInsert, /edited/);
    assert.notEqual(result.afterAtomicInsert, result.original);
    assert.equal(result.undoApplied, true);
    assert.equal(result.afterAtomicUndo, result.original, 'pending edit and row insertion must undo together');
    assert.equal(result.redoApplied, true);
    assert.equal(result.afterAtomicRedo, result.afterAtomicInsert);
    assert.deepEqual(result.contextActions, [
      'Insert row above',
      'Insert row below',
      'Delete row',
      'Insert column left',
      'Insert column right',
      'Delete column',
      'Delete table',
      'Move row up',
      'Move row down',
      'Move column left',
      'Move column right',
      'Align selected column left',
      'Align selected column center',
      'Align selected column right',
      'Sort ascending',
      'Sort descending'
    ], 'the contextual menu must expose every structure, movement and alignment command exactly once');
    assert.equal(result.sortingCapabilityCount, 2, 'Table sorting exposes only the two immediate direction commands');
    assert.match(result.afterRapidMultiTable, /\| C\s+\| D\s+\|\n\| ---:\s+\| ---\s+\|/);
    assert.equal(result.contextTriggerCount, 2);
    assert.equal(result.contextMenuCount, 2);
    assert.equal(result.stickyToolbarBandCount, 0, 'contextual controls must not reserve a sticky toolbar band');
    assert.ok(result.resizeHandleCount >= 4, 'Column Width controls must remain available');
    assert.equal(result.stickyCount, 2, 'Sticky Header lifecycle must remain mounted per table');
    assert.equal(result.detachedConsumed, true, 'detached contextual control keeps browser-default suppression without reviving Runtime');
    assert.match(result.afterQueuedCoordinateChange, /\| one\s+\| 1\s+\|/);
    assert.doesNotMatch(
      result.afterQueuedCoordinateChange,
      /\| two\s+\| 2\s+\|/,
      'queued commands must use the row captured by their request, not the later active cell'
    );
    assert.equal(
      result.afterExternalPresentation,
      result.externalText,
      'external presentation must invalidate queued commands from the previous document scope'
    );
    assert.equal(result.afterFullRangeRowDelete, result.rowGuardText, 'deleting every body row must be a strict no-op');
    assert.equal(result.afterFullRangeColumnDelete, result.columnGuardText, 'deleting every column must be a strict no-op');
    assert.match(result.afterQueuedDoubleDelete, /\| two\s+\|/, 'queued deletion must not remove the last body row');
    assert.ok(result.retryDispatchFailed && result.blurDispatchFailed && result.saveDispatchFailed,
      'every injected failure must reach a document-changing dispatch');
    assert.equal(result.afterFailedDispatch, result.dispatchFailureText, 'failed structure dispatch must not change Markdown');
    assert.equal(result.retainedAfterFailedDispatch, 'retry kept', 'failed structure dispatch must retain the visible pending edit');
    assert.match(result.afterDispatchRetry, /\| retry kept\s+\|\n\|\s+\|/, 'retry must atomically apply the retained edit and command');
    assert.deepEqual(result.retryHistory, { undo: 1, redo: 0 }, 'dispatch retry must create one history item');
    assert.equal(result.retryUndo, true, 'dispatch retry undo must be accepted');
    assert.equal(result.retryRedo, true, 'dispatch retry redo must be accepted');
    assert.match(result.afterBlurRecovery, /\| blur kept\s+\|/, 'blur boundary must persist the edit retained after dispatch failure');
    assert.deepEqual(result.blurHistory, { undo: 1, redo: 0 }, 'blur recovery must create one history item');
    assert.equal(result.saveCommitted, true, 'save boundary must collect the edit retained after dispatch failure');
    assert.match(result.afterSaveRecovery, /\| save kept\s+\|/, 'save boundary must persist the retained edit');
    assert.doesNotMatch(result.afterSaveRecovery, /:---/, 'failed alignment must not leak into save recovery');
    assert.deepEqual(result.saveHistory, { undo: 1, redo: 0 }, 'save recovery must create one history item');
    assert.equal(result.saveUndo, true, 'save recovery undo must be accepted');
    assert.equal(result.saveRedo, true, 'save recovery redo must be accepted');

    type MatrixCase = {
      name: string;
      title: string;
      edit: { row: number; col: number };
      target: { row: number; col: number };
      expected: string;
      focus: { row: number; col: number };
      caret?: number;
    };
    const matrixOriginal = [
      '| A | B |',
      '| --- | --- |',
      '| one | two |',
      '| three | four |'
    ].join('\n');
    const matrixCases: MatrixCase[] = [
      {
        name: 'insert row above', title: 'Insert row above', edit: { row: 1, col: 0 }, target: { row: 1, col: 0 },
        expected: ['| A | B |', '| --- | --- |', '|  |  |', '| one! | two |', '| three | four |'].join('\n'),
        focus: { row: 2, col: 0 }, caret: 2
      },
      {
        name: 'insert row below', title: 'Insert row below', edit: { row: 1, col: 0 }, target: { row: 1, col: 0 },
        expected: ['| A | B |', '| --- | --- |', '| one! | two |', '|  |  |', '| three | four |'].join('\n'),
        focus: { row: 1, col: 0 }, caret: 2
      },
      {
        name: 'move row up', title: 'Move row up', edit: { row: 1, col: 0 }, target: { row: 2, col: 0 },
        expected: ['| A | B |', '| --- | --- |', '| three | four |', '| one! | two |'].join('\n'),
        focus: { row: 1, col: 0 }
      },
      {
        name: 'move row down', title: 'Move row down', edit: { row: 2, col: 0 }, target: { row: 1, col: 0 },
        expected: ['| A | B |', '| --- | --- |', '| three! | four |', '| one | two |'].join('\n'),
        focus: { row: 2, col: 0 }
      },
      {
        name: 'delete row', title: 'Delete row', edit: { row: 1, col: 0 }, target: { row: 2, col: 0 },
        expected: ['| A | B |', '| --- | --- |', '| one! | two |'].join('\n'),
        focus: { row: 1, col: 0 }
      },
      {
        name: 'insert column left', title: 'Insert column left', edit: { row: 1, col: 1 }, target: { row: 1, col: 1 },
        expected: ['| A |  | B |', '| --- | --- | --- |', '| one |  | two! |', '| three |  | four |'].join('\n'),
        focus: { row: 1, col: 2 }, caret: 2
      },
      {
        name: 'insert column right', title: 'Insert column right', edit: { row: 1, col: 0 }, target: { row: 1, col: 0 },
        expected: ['| A |  | B |', '| --- | --- | --- |', '| one! |  | two |', '| three |  | four |'].join('\n'),
        focus: { row: 1, col: 0 }, caret: 2
      },
      {
        name: 'move column left', title: 'Move column left', edit: { row: 1, col: 0 }, target: { row: 1, col: 1 },
        expected: ['| B | A |', '| --- | --- |', '| two | one! |', '| four | three |'].join('\n'),
        focus: { row: 1, col: 0 }
      },
      {
        name: 'move column right', title: 'Move column right', edit: { row: 1, col: 1 }, target: { row: 1, col: 0 },
        expected: ['| B | A |', '| --- | --- |', '| two! | one |', '| four | three |'].join('\n'),
        focus: { row: 1, col: 1 }
      },
      {
        name: 'delete column', title: 'Delete column', edit: { row: 1, col: 0 }, target: { row: 1, col: 1 },
        expected: ['| A |', '| --- |', '| one! |', '| three |'].join('\n'),
        focus: { row: 1, col: 0 }
      },
      {
        name: 'align left', title: 'Align selected column left', edit: { row: 1, col: 0 }, target: { row: 1, col: 0 },
        expected: ['| A | B |', '| :--- | --- |', '| one! | two |', '| three | four |'].join('\n'),
        focus: { row: 1, col: 0 }
      },
      {
        name: 'align center', title: 'Align selected column center', edit: { row: 1, col: 0 }, target: { row: 1, col: 0 },
        expected: ['| A | B |', '| :---: | --- |', '| one! | two |', '| three | four |'].join('\n'),
        focus: { row: 1, col: 0 }
      },
      {
        name: 'align right', title: 'Align selected column right', edit: { row: 1, col: 0 }, target: { row: 1, col: 0 },
        expected: ['| A | B |', '| ---: | --- |', '| one! | two |', '| three | four |'].join('\n'),
        focus: { row: 1, col: 0 }
      },
      {
        name: 'sort ascending', title: 'Sort ascending', edit: { row: 1, col: 0 }, target: { row: 1, col: 1 },
        expected: ['| A | B |', '| --- | --- |', '| three | four |', '| one! | two |'].join('\n'),
        focus: { row: 2, col: 1 }
      },
      {
        name: 'sort descending', title: 'Sort descending', edit: { row: 1, col: 0 }, target: { row: 1, col: 0 },
        expected: ['| A | B |', '| --- | --- |', '| three | four |', '| one! | two |'].join('\n'),
        focus: { row: 2, col: 0 }
      }
    ];

    for (const matrixCase of matrixCases) {
      await page.evaluate((text) => {
        const candidate = window as typeof window & { __tableCommandMatrixEditor?: any };
        candidate.__tableCommandMatrixEditor?.destroy();
        const app = document.getElementById('app')!;
        app.replaceChildren();
        const editor = (window as any).TableStabilityHarness.createEditor({
          parent: app,
          text,
          initialMode: 'live',
          onApplyChanges() {}
        });
        candidate.__tableCommandMatrixEditor = editor;
      }, matrixOriginal);
      await page.waitForSelector('.meo-md-html-table-shell tbody textarea');

      const editSelector = `textarea[data-table-row="${matrixCase.edit.row}"][data-table-col="${matrixCase.edit.col}"]`;
      await page.click(editSelector);
      await page.keyboard.press('End');
      await page.keyboard.type('!');
      // Establish a committed edit, independently of the 250ms auto-commit timer.
      // The next structural command must own its own undo boundary.
      const editedBaseline = await page.evaluate(() => {
        const editor = (window as any).__tableCommandMatrixEditor;
        editor.commitTransientEdits();
        return editor.getText();
      });
      await page.waitForSelector('.meo-md-html-table-shell tbody textarea');
      const beforeCommand = await page.evaluate(({ target, caret }) => {
        const editor = (window as any).__tableCommandMatrixEditor;
        const view = editor.view;
        const before = {
          history: editor.getHistoryDepth(),
          scrollTop: view.scrollDOM.scrollTop
        };
        const input = document.querySelector<HTMLTextAreaElement>(
          `textarea[data-table-row="${target.row}"][data-table-col="${target.col}"]`
        )!;
        const rect = input.closest('td')!.getBoundingClientRect();
        const pointer = {
          button: 0,
          bubbles: true,
          cancelable: true,
          pointerId: 101,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2
        };
        input.dispatchEvent(new PointerEvent('pointerdown', pointer));
        input.dispatchEvent(new PointerEvent('pointerup', pointer));
        if (caret !== undefined) {
          input.focus({ preventScroll: true });
          input.setSelectionRange(caret, caret);
        }
        return before;
      }, { target: matrixCase.target, caret: matrixCase.caret });
      await page.evaluate((title) => {
        const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.meo-md-html-table-context-btn'))
          .find((candidate) => candidate.dataset.tooltip === title)!;
        button.click();
      }, matrixCase.title);
      await page.waitForFunction((expected) => (
        (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === expected
      ), {}, matrixCase.expected);

      const afterCommand = await page.evaluate(() => {
        const editor = (window as any).__tableCommandMatrixEditor;
        const active = document.activeElement;
        return {
          markdown: editor.view.state.doc.toString(),
          history: editor.getHistoryDepth(),
          focus: active instanceof HTMLTextAreaElement ? {
            row: Number(active.dataset.tableRow),
            col: Number(active.dataset.tableCol),
            start: active.selectionStart,
            end: active.selectionEnd
          } : null,
          scrollTop: editor.view.scrollDOM.scrollTop
        };
      });
      assert.equal(afterCommand.markdown, matrixCase.expected, `${matrixCase.name}: exact Markdown`);
      assert.deepEqual(beforeCommand.history, { undo: 1, redo: 0 }, `${matrixCase.name}: committed edit baseline`);
      assert.deepEqual(afterCommand.history, { undo: 2, redo: 0 }, `${matrixCase.name}: one additional Editor History item`);
      assert.deepEqual(afterCommand.focus, {
        ...matrixCase.focus,
        start: matrixCase.caret ?? 0,
        end: matrixCase.caret ?? 0
      }, `${matrixCase.name}: focus/caret`);
      assert.equal(afterCommand.scrollTop, beforeCommand.scrollTop, `${matrixCase.name}: scroll continuity`);

      assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.undo()), true, `${matrixCase.name}: undo accepted`);
      await page.waitForFunction((expected) => (
        (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === expected
      ), {}, editedBaseline);
      const afterUndo = await page.evaluate(() => {
        const editor = (window as any).__tableCommandMatrixEditor;
        return { markdown: editor.view.state.doc.toString(), history: editor.getHistoryDepth(), scrollTop: editor.view.scrollDOM.scrollTop };
      });
      assert.equal(afterUndo.markdown, editedBaseline, `${matrixCase.name}: exact undo Markdown`);
      assert.deepEqual(afterUndo.history, { undo: 1, redo: 1 }, `${matrixCase.name}: undo history depth`);
      assert.equal(afterUndo.scrollTop, beforeCommand.scrollTop, `${matrixCase.name}: undo scroll continuity`);

      assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.redo()), true, `${matrixCase.name}: redo accepted`);
      await page.waitForFunction((expected) => (
        (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === expected
      ), {}, matrixCase.expected);
      const afterRedo = await page.evaluate(() => {
        const editor = (window as any).__tableCommandMatrixEditor;
        return { markdown: editor.view.state.doc.toString(), history: editor.getHistoryDepth(), scrollTop: editor.view.scrollDOM.scrollTop };
      });
      assert.equal(afterRedo.markdown, matrixCase.expected, `${matrixCase.name}: exact redo Markdown`);
      assert.deepEqual(afterRedo.history, { undo: 2, redo: 0 }, `${matrixCase.name}: redo history depth`);
      assert.equal(afterRedo.scrollTop, beforeCommand.scrollTop, `${matrixCase.name}: redo scroll continuity`);
      assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.undo()), true);
      await page.waitForFunction(expected => (window as any).__tableCommandMatrixEditor.getText() === expected, {}, editedBaseline);
      assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.undo()), true);
      await page.waitForFunction(expected => (window as any).__tableCommandMatrixEditor.getText() === expected, {}, matrixOriginal);

    }

    await page.evaluate(text => {
      (window as any).__tableCommandMatrixEditor.destroy();
      document.getElementById('app')!.replaceChildren();
      (window as any).__tableCommandMatrixEditor = (window as any).TableStabilityHarness.createEditor({
        parent: document.getElementById('app')!, text, initialMode: 'live', onApplyChanges() {}
      });
    }, matrixOriginal);
    await page.waitForSelector('.meo-md-html-table-shell tbody textarea');
    const pendingCommand = await page.evaluate(() => {
      const editor = (window as any).__tableCommandMatrixEditor;
      const input = document.querySelector<HTMLTextAreaElement>('textarea[data-table-row="1"][data-table-col="0"]')!;
      const rect = input.closest('td')!.getBoundingClientRect();
      const pointer = {button: 0, bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2};
      input.dispatchEvent(new PointerEvent('pointerdown', pointer));
      input.dispatchEvent(new PointerEvent('pointerup', pointer));
      input.focus({preventScroll: true});
      input.setSelectionRange(input.value.length, input.value.length);
      input.setRangeText('!', input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: '!'}));
      const before = editor.getHistoryDepth();
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.meo-md-html-table-context-btn'))
        .find(button => button.dataset.tooltip === 'Align selected column center')!;
      button.click();
      return {before, after: editor.getHistoryDepth(), text: editor.getText()};
    });
    assert.deepEqual(pendingCommand.before, {undo: 0, redo: 0});
    assert.deepEqual(pendingCommand.after, {undo: 1, redo: 0}, 'pending text and command form one atomic history entry');
    assert.equal(pendingCommand.text, matrixCases.find(candidate => candidate.name === 'align center')!.expected);
    assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.undo()), true);
    await page.waitForFunction(expected => (window as any).__tableCommandMatrixEditor.getText() === expected, {}, matrixOriginal);

    const rangeOriginal = [
      '| A | B | C |',
      '| --- | --- | --- |',
      '| a1 | b1 | c1 |',
      '| a2 | b2 | c2 |',
      '| a3 | b3 | c3 |'
    ].join('\n');
    const resetRangeEditor = async (text = rangeOriginal) => {
      await page.evaluate((text) => {
        const candidate = window as typeof window & { __tableCommandMatrixEditor?: any };
        candidate.__tableCommandMatrixEditor?.destroy();
        document.getElementById('app')!.replaceChildren();
        candidate.__tableCommandMatrixEditor = (window as any).TableStabilityHarness.createEditor({
          parent: document.getElementById('app')!, text, initialMode: 'live', onApplyChanges() {}
        });
      }, text);
      await page.waitForSelector('.meo-md-html-table-shell tbody textarea');
    };
    const dragRange = async (from: string, to: string) => {
      const points = await page.evaluate(([firstSelector, lastSelector]) => (
        [firstSelector, lastSelector].map((selector) => {
          const rect = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })
      ), [from, to]);
      await page.mouse.move(points[0].x, points[0].y);
      await page.mouse.down();
      await page.mouse.move(points[1].x, points[1].y, { steps: 4 });
      await page.mouse.up();
    };
    const invokeRangeCommand = async (title: string) => {
      await page.evaluate((label) => {
        const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.meo-md-html-table-context-btn'))
          .find((candidate) => candidate.dataset.tooltip === label)!;
        button.click();
      }, title);
    };

    await resetRangeEditor();
    await dragRange(
      'tbody tr:nth-child(1) td:nth-child(1) .meo-md-html-table-cell-preview',
      'tbody tr:nth-child(2) td:nth-child(3) .meo-md-html-table-cell-preview'
    );
    await invokeRangeCommand('Move row down');
    const movedRows = ['| A | B | C |', '| --- | --- | --- |', '| a3 | b3 | c3 |', '| a1 | b1 | c1 |', '| a2 | b2 | c2 |'].join('\n');
    await page.waitForFunction((expected) => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === expected, {}, movedRows);

    await resetRangeEditor();
    await dragRange(
      'tbody tr:nth-child(1) td:nth-child(1) .meo-md-html-table-cell-preview',
      'tbody tr:nth-child(2) td:nth-child(2) .meo-md-html-table-cell-preview'
    );
    await invokeRangeCommand('Move column right');
    const movedColumns = ['| C | A | B |', '| --- | --- | --- |', '| c1 | a1 | b1 |', '| c2 | a2 | b2 |', '| c3 | a3 | b3 |'].join('\n');
    await page.waitForFunction((expected) => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === expected, {}, movedColumns);

    await resetRangeEditor();
    await dragRange(
      'tbody tr:nth-child(1) td:nth-child(1) .meo-md-html-table-cell-preview',
      'tbody tr:nth-child(1) td:nth-child(2) .meo-md-html-table-cell-preview'
    );
    await invokeRangeCommand('Align selected column right');
    const alignedColumns = ['| A | B | C |', '| ---: | ---: | --- |', '| a1 | b1 | c1 |', '| a2 | b2 | c2 |', '| a3 | b3 | c3 |'].join('\n');
    await page.waitForFunction((expected) => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === expected, {}, alignedColumns);

    const sortRows = [
      '| 项目10 | 10 | `code` |',
      '| 项目2 | **2** | second |',
      '| 项目1 | [2](https://example.com) | third |',
      '| 项目20 |  | empty |'
    ];
    const sortHeader = '| Name | Count | Notes |\n| --- | ---: | --- |\n';
    const sortOriginal = sortHeader + sortRows.join('\n');
    for (const test of [
      { column: 1, row: 1, direction: 'ascending', order: [1, 2, 0, 3], focusRow: 3 },
      { column: 1, row: 1, direction: 'descending', order: [0, 1, 2, 3], focusRow: 1 },
      { column: 0, row: 1, direction: 'ascending', order: [2, 1, 0, 3], focusRow: 3 },
      { column: 1, row: 0, direction: 'ascending', order: [1, 2, 0, 3], focusRow: 0 }
    ]) {
      await resetRangeEditor(sortOriginal);
      await page.$eval(`textarea[data-table-row="${test.row}"][data-table-col="${test.column}"]`, input => (input as HTMLTextAreaElement).focus());
      await invokeRangeCommand(test.direction === 'ascending' ? 'Sort ascending' : 'Sort descending');
      const expected = sortHeader + test.order.map(index => sortRows[index]).join('\n');
      await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, expected);
      await page.waitForFunction(({ row, col }) => {
        const active = document.activeElement as HTMLTextAreaElement;
        return active?.dataset.tableRow === String(row) && active.dataset.tableCol === String(col);
      }, {}, { row: test.focusRow, col: test.column });
      if (expected !== sortOriginal) {
        assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.undo()), true);
        await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, sortOriginal);
        assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.redo()), true);
        await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, expected);
      }
    }

    await resetRangeEditor(sortOriginal);
    await dragRange('tbody tr:nth-child(1) td:nth-child(2) .meo-md-html-table-cell-preview', 'tbody tr:nth-child(2) td:nth-child(3) .meo-md-html-table-cell-preview');
    await invokeRangeCommand('Sort ascending');
    await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, sortHeader + [1, 2, 0, 3].map(index => sortRows[index]).join('\n'));
    assert.equal(await page.$$eval('.meo-md-html-table-cell-selected', cells => cells.length), 0, 'sorting ends the old rectangle');

    await resetRangeEditor(sortOriginal);
    await page.evaluate(() => {
      const input = document.querySelector<HTMLTextAreaElement>('textarea[data-table-row="1"][data-table-col="1"]')!;
      input.focus();
      input.value = '1';
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '1' }));
      document.querySelector<HTMLButtonElement>('button[data-command="sort-ascending"]')!.click();
    });
    const pendingSortExpected = sortOriginal.replace('| 项目10 | 10 |', '| 项目10 | 1 |');
    await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, pendingSortExpected);
    assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.undo()), true);
    await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, sortOriginal);

    const deleteOriginal = 'before\n\n' + sortOriginal + '\n\nafter\n\n| Other |\n| --- |\n| untouched |';
    const deleted = 'before\n\n\n\nafter\n\n| Other |\n| --- |\n| untouched |';
    await resetRangeEditor(deleteOriginal);
    await page.$eval('tbody textarea', input => (input as HTMLTextAreaElement).focus());
    await page.click('.meo-md-html-table-context-trigger');
    const deleteButton = '.meo-md-html-table-shell button[data-command="delete-table"]';
    const deleteStart = await page.$eval(deleteButton, button => ({ width: button.getBoundingClientRect().width, color: getComputedStyle(button).color }));
    await page.click(deleteButton);
    assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.view.state.doc.toString()), deleteOriginal);
    assert.equal(await page.$eval(deleteButton, button => button.textContent), 'Delete table');
    assert.equal(await page.$eval(deleteButton, button => button.classList.contains('is-delete-armed')), true);
    // Wall-clock timers can run before Chromium advances its animation frame.
    await page.waitForFunction(({ selector, startWidth }) => {
      const button = document.querySelector(selector);
      return button && button.getBoundingClientRect().width > startWidth;
    }, { polling: 'raf', timeout: 1200 }, { selector: deleteButton, startWidth: deleteStart.width });
    const middleWidth = await page.$eval(deleteButton, button => button.getBoundingClientRect().width);
    assert.ok(middleWidth > deleteStart.width, 'the confirmation expands with a width transition');
    await page.waitForFunction(selector => !document.querySelector(selector)!.classList.contains('is-delete-armed'), { timeout: 4500 }, deleteButton);
    assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.view.state.doc.toString()), deleteOriginal, 'timeout only cancels confirmation');
    await page.click(deleteButton);
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval(deleteButton, button => button.classList.contains('is-delete-armed')), false);
    await page.click(deleteButton);
    await page.waitForFunction(selector => {
      const button = document.querySelector(selector)!;
      return Math.abs(button.getBoundingClientRect().width - Number.parseFloat(getComputedStyle(button).getPropertyValue('--meo-table-delete-confirm-width'))) < 0.5;
    }, {}, deleteButton);
    await page.hover('.meo-md-html-table-context-next');
    const nextLeftBeforePress = await page.$eval('.meo-md-html-table-context-next', button => button.getBoundingClientRect().left);
    await page.mouse.down();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 150)));
    const nextLeftWhilePressed = await page.$eval('.meo-md-html-table-context-next', button => button.getBoundingClientRect().left);
    await page.mouse.up();
    assert.ok(Math.abs(nextLeftWhilePressed - nextLeftBeforePress) <= 0.5,
      `next must remain under the pointer until release: ${nextLeftBeforePress} -> ${nextLeftWhilePressed}`);
    assert.equal(await page.$eval('.meo-md-html-table-context-menu', menu => (menu as HTMLElement).dataset.activePage), 'arrangement',
      'pressing next while delete confirmation is expanded must page on the same click');
    await page.click('.meo-md-html-table-context-previous');
    assert.equal(await page.$eval(deleteButton, button => button.classList.contains('is-delete-armed')), false, 'paging cancels confirmation');
    await page.click(deleteButton);
    await page.click(deleteButton);
    await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, deleted);
    assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.view.hasFocus), true, 'deletion returns focus to the editor');
    assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.undo()), true);
    await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, deleteOriginal);
    assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.redo()), true);
    await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, deleted);
    await resetRangeEditor(sortOriginal);
    await page.$eval('tbody textarea', input => (input as HTMLTextAreaElement).focus());
    await page.click('.meo-md-html-table-context-trigger');
    await page.click(deleteButton);
    await page.click(deleteButton);
    await page.waitForFunction(() => (window as any).__tableCommandMatrixEditor.view.state.doc.length === 0);
    assert.equal(await page.evaluate(() => (window as any).__tableCommandMatrixEditor.undo()), true);
    await page.waitForFunction(text => (window as any).__tableCommandMatrixEditor.view.state.doc.toString() === text, {}, sortOriginal);
  } finally {
    await browser.close();
  }
}

try {
  await main();
  console.log('table command production cutover checks passed');
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
