import assert from 'node:assert/strict';
import { browser, server, open, frames } from './input-presentation-test-helpers';
import { closeTestBrowser } from './browser-test-helpers';

// The Review tab in the sidebar lists comments and changes, and a row moves the editor to its text.
const text = '# T\n\n' + Array.from({ length: 60 }, (_, i) => `Paragraph ${i} filler text.\n`).join('\n')
  + '\nTarget {==marked==}{>>#c1 @me: remember<<} and {++added++} and {--gone--} end.\n\n' + 'tail\n\n'.repeat(40);
let failure: unknown;
let failed = false;
try {
  for (const mode of ['source', 'live'] as const) {
    const page = await browser.newPage();
    await open(page, text, false, mode);
    // With CriticMarkup off the button is still usable: it turns the feature on and opens the review tab.
    await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'criticMarkupChanged', enabled: false } })));
    await frames(page);
    await page.click('[data-action="settings"]');
    assert.equal(await page.$eval('[data-action="criticComments"]', button => (button as HTMLButtonElement).disabled), false,
      `${mode}: the comments button is not disabled while CriticMarkup is off`);
    await page.click('[data-action="criticComments"]');
    await frames(page);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('meo-critic-markup')), true,
      `${mode}: the comments button turns CriticMarkup on`);
    await page.click('[data-action="settings"]');
    await page.click('[data-action="criticComments"]');
    await frames(page);
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>('#meo-sidebar-pane-review')?.hidden), false,
      `${mode}: the comments button opens the Review tab`);
    const filters = await page.$$eval('.meo-critic-comments-show-option', buttons => buttons.map(button => button.textContent));
    assert.equal(filters.length, 3, `${mode}: All / Changes / Comments filter`);
    const count = (selector: string) => page.$$eval(selector, nodes => nodes.length);
    assert.equal(await count('.meo-critic-change'), 2);
    assert.equal(await count('.meo-critic-comments-item:not(.meo-critic-change)'), 1);
    for (const [filter, changes, comments] of [[1, 2, 0], [2, 0, 1], [0, 2, 1]] as const) {
      await (await page.$$('.meo-critic-comments-show-option'))[filter]!.click();
      assert.equal(await count('.meo-critic-change'), changes, `${mode}: filter ${filter} changes`);
      assert.equal(await count('.meo-critic-comments-item:not(.meo-critic-change)'), comments, `${mode}: filter ${filter} comments`);
    }
    const rows = await page.$$('#meo-sidebar-pane-review .meo-critic-comments-row');
    assert.equal(rows.length, 3);
    for (const [index, expected] of ['added', 'gone', 'marked'].entries()) {
      await page.evaluate(() => { document.querySelector('.cm-scroller')!.scrollTop = 0; });
      await frames(page);
      await rows[index]!.click();
      await page.waitForFunction(() => document.querySelector('.cm-scroller')!.scrollTop > 0, { timeout: 5_000 });
      await frames(page);
      const reached = await page.evaluate(() => {
        const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0).getBoundingClientRect() : null;
        return { selected: window.getSelection()?.toString() ?? '', top: range?.top ?? -1, height: innerHeight };
      });
      assert.ok(reached.selected.includes(expected), `${mode}: row ${index} selects its text (${reached.selected})`);
      assert.ok(reached.top >= 0 && reached.top < reached.height, `${mode}: row ${index} brings its text into view`);
    }
    await page.close();
  }
  console.log('CriticMarkup review panel test passed');
} catch (error) { failed = true; failure = error; } finally {
  server.stop(true);
  if (failed) await closeTestBrowser(browser, failure);
  else await closeTestBrowser(browser);
}
if (failed) throw failure;
