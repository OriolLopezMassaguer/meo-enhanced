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
    const count = (selector: string) => page.$$eval(selector, nodes => nodes.length);
    const comments = '.meo-critic-comments-item:not(.meo-critic-change):not(.is-highlight)';
    const kindChips = '.meo-critic-filter:not(.is-types) .meo-critic-chip';
    const toggleChip = async (index: number) => { await (await page.$$(kindChips))[index]!.click(); await frames(page); };
    assert.deepEqual(await page.$$eval(kindChips, chips => chips.map(chip => chip.textContent)),
      ['Additions1', 'Deletions1', 'Substitutions0', 'Highlights0', 'Comments1'], `${mode}: one filter chip per kind, with its count`);
    assert.deepEqual(await page.$$eval('.meo-critic-filter.is-types .meo-critic-chip', chips => chips.map(chip => chip.textContent)), ['No type1'],
      `${mode}: only the comment types the document uses get a chip`);
    assert.equal(await count('.meo-critic-change'), 2);
    assert.equal(await count(comments), 1);
    // Comments are listed first, so a long run of changes never pushes them off screen.
    assert.deepEqual(await page.$$eval('#meo-sidebar-pane-review .meo-critic-comments-section', nodes => nodes.map(node => node.textContent)),
      ['▾ CriticMarkup comments (1)', '▾ Changes (2)'], `${mode}: comments section first, with counts`);
    // [kind chip to switch off, changes left, comments left]
    for (const [chip, changes, left] of [[0, 1, 1], [1, 1, 1], [4, 2, 0]] as const) {
      await toggleChip(chip);
      assert.equal(await count('.meo-critic-change'), changes, `${mode}: chip ${chip} off, changes`);
      assert.equal(await count(comments), left, `${mode}: chip ${chip} off, comments`);
      assert.equal(await page.$eval(`${kindChips}:nth-child(${chip + 1})`, node => node.getAttribute('aria-pressed')), 'false', `${mode}: chip ${chip} is pressed off`);
      await toggleChip(chip);
      assert.equal(await count('.meo-critic-change'), 2, `${mode}: chip ${chip} back on, changes`);
      assert.equal(await count(comments), 1, `${mode}: chip ${chip} back on, comments`);
    }
    await toggleChip(0);
    await toggleChip(1);
    assert.equal(await count('.meo-critic-change'), 0, `${mode}: additions and deletions off leaves no change rows`);
    await page.click('.meo-critic-chip.is-reset');
    await frames(page);
    assert.equal(await count('.meo-critic-change'), 2, `${mode}: the reset chip shows everything again`);
    assert.equal(await count('.meo-critic-chip.is-reset'), 0, `${mode}: no reset chip while nothing is hidden`);
    // A section folds away without touching the filters.
    await (await page.$$('#meo-sidebar-pane-review .meo-critic-comments-section'))[0]!.click();
    await frames(page);
    assert.equal(await count(comments), 0, `${mode}: folded comments section lists nothing`);
    assert.equal(await count('.meo-critic-change'), 2, `${mode}: changes stay while comments are folded`);
    assert.equal(await page.$eval('#meo-sidebar-pane-review .meo-critic-comments-section', node => node.getAttribute('aria-expanded')), 'false');
    await (await page.$$('#meo-sidebar-pane-review .meo-critic-comments-section'))[0]!.click();
    await frames(page);
    assert.equal(await count(comments), 1, `${mode}: unfolding brings the comments back`);
    const rows = await page.$$('#meo-sidebar-pane-review .meo-critic-comments-row');
    assert.equal(rows.length, 3);
    for (const [index, expected] of ['marked', 'added', 'gone'].entries()) {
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
    // The insert row acts on the editor selection and the panel then lists the new mark.
    const selectInEditor = (needle: string) => page.evaluate((text) => {
      const walker = document.createTreeWalker(document.querySelector('.cm-content')!, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + text.length);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        return true;
      }
      return false;
    }, needle);
    await page.focus('.cm-content');
    assert.equal(await selectInEditor('end.'), true, `${mode}: the text to select is on screen`);
    await frames(page);
    await page.click('[aria-label="Add CriticMarkup addition"]');
    await frames(page);
    assert.equal(await count('.meo-critic-change'), 3, `${mode}: the new addition is listed`);
    assert.ok((await page.$$eval('.meo-critic-change .meo-critic-comments-body', nodes => nodes.map(node => node.textContent))).some(body => body === 'end.'),
      `${mode}: the insert row wrapped the selection as an addition`);
    const taggedComments = await count(comments);
    await page.click('.meo-critic-insert-tags .meo-critic-chip:nth-child(6)');
    await frames(page);
    assert.equal(await count(comments), taggedComments + 1, `${mode}: the type chip adds a comment`);
    assert.deepEqual(await page.$$eval('.meo-critic-filter.is-types .meo-critic-chip', chips => chips.map(chip => chip.textContent)), ['INTERPRETACIÓN1', 'No type1'],
      `${mode}: the new comment is tagged and its type gets a filter chip`);
    await page.close();
  }
  console.log('CriticMarkup review panel test passed');
} catch (error) { failed = true; failure = error; } finally {
  server.stop(true);
  if (failed) await closeTestBrowser(browser, failure);
  else await closeTestBrowser(browser);
}
if (failed) throw failure;
