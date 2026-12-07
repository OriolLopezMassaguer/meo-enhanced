**Title:** `test-slash-commands-production.ts` fails on Windows 11 (Edge 157 and Chrome 156): slash menu stays open after native table cell is scrolled to top

**Body:**

`scripts/test-slash-commands-production.ts` fails every time on my machine, on current `main` without any local changes.

**Environment**
- Windows 11 Pro Insider Preview 10.0.26340, x64
- meo-enhanced 0.3.37, commit `db0be1e0`
- Bun 1.4.3, Node v24.13.1, puppeteer-core 24.37.5
- Microsoft Edge 157.0.4341.24 (the default pick of `browser-test-helpers.ts`) and Google Chrome 156.0.8078.49 (via `MEO_TEST_BROWSER`). Both fail.

**Reproduce**
```
bun install
bun scripts/test-slash-commands-production.ts
```
It also fails as step `1-29-1` of `bun scripts/test-workflow.ts regression --confirm-long-run`; the other 28 steps pass.

**Result**
```
TimeoutError: Waiting failed: 1000ms exceeded
    at scripts/test-slash-commands-production.ts:38:99
```
Line 38 is the `closed()` helper. It is called from the last scenario (around line 685):
```ts
await prepareCell('word '.repeat(50));
// textarea forced to height/max-height 32px, overflow-y auto
await page.keyboard.type('/b'); await open();   // popup opens, passes
// textarea.scrollTop = 0
await closed();                                 // popup still visible after 1000 ms
```
The dumped state shows the menu is open and correct (bold, bolditalic, subscript, linebreak), the cell text is `...word word/b`, and the focused element is the `data-table-row="1" data-table-col="0"` textarea clamped to 32 px.

I ran it 5 times and it failed at the same line each time, so it is not intermittent.

**Questions**
- Does this pass on your machine? I wonder whether it depends on the Windows build (I am on an Insider build) or the Chromium version.
- Is the menu meant to close on the textarea `scroll` event, or on a later layout pass? A programmatic `scrollTop = 0` may not trigger the close path, or the 1000 ms window may be too short.

I have not tested macOS, Linux or a stable Windows build. Happy to try a patch or collect more output if useful.
