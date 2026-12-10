# Known issue: slash menu stays open after a native table cell scrolls (`test-slash-commands-production.ts`)

TODO: open the upstream issue (text ready in `docs/issue-draft-slash-menu-native-cell-scroll.md`), then replace this line with the issue link.

Status: reproduced, unfixed. Present in unmodified upstream `huangko555/meo-enhanced` `main`, so it is not caused by the CriticMarkup fork.

## Summary

`scripts/test-slash-commands-production.ts` fails on Windows 11 in both Microsoft Edge and Google Chrome. The last scenario of the test types `/b` into a native table cell whose textarea is clamped to 32 px and scrolls, then scrolls the textarea back to the top and expects the slash menu to close within 1000 ms. The menu is still open when the wait expires.

## Environment where it was reproduced

| Item | Value |
|---|---|
| OS | Windows 11 Pro Insider Preview, 10.0.26340 (build 26340), x64 |
| Extension version | 0.3.37 (`package.json`) |
| Upstream commit | `db0be1e0` (`upstream/main`, "fix: bound refreshed font byte cache") |
| Fork commit | `df957545` (`main`, upstream 0.3.37 merged) |
| Bun | 1.4.3 |
| Node | v24.13.1 |
| puppeteer-core | 24.37.5 |
| Browser 1 (default pick) | Microsoft Edge 157.0.4341.24 (`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`) |
| Browser 2 (`MEO_TEST_BROWSER`) | Google Chrome 156.0.8078.49 (`C:\Program Files (x86)\Google\Chrome\Application\chrome.exe`) |

`scripts/browser-test-helpers.ts` tries Edge before Chrome on Windows, so a plain run uses Edge.

## Reproduction

```powershell
cd C:\proyectos\meo-enhanced
bun install
bun scripts/test-slash-commands-production.ts
# Chrome instead of Edge:
$env:MEO_TEST_BROWSER = 'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
bun scripts/test-slash-commands-production.ts
```

The same failure also appears through `bun scripts/test-workflow.ts regression --confirm-long-run` (step `1-29-1`, about 100 s into that step).

## Observed result

Runs on 2026-10-29, all identical:

| Run | Source tree | Browser | Result |
|---|---|---|---|
| 1 | fork `merge-upstream-0.3.37` | Edge 157 | fails |
| 2 | clean worktree of `upstream/main` (`db0be1e0`) | Edge 157 | fails |
| 3 | fork `main` | Edge 157 | fails |
| 4 | fork `main` | Edge 157 | fails |
| 5 | fork `main` | Chrome 156 | fails |

It fails every time, about 96 s in on Edge and 111 s in on Chrome. It is not intermittent.

```text
Slash failure: { text: "| A | B |\n| --- | --- |\n| word word ... word word/b  | x |", active: "<textarea rows=\"1\" ... data-table-row=\"1\" data-table-col=\"0\" style=\"... height: 32px; max-height: 32px; overflow-y: auto;\" aria-controls=\"meo-input-suggestions-...\" ...", popup: "<div class=\"meo-input-suggestions meo-slash-suggestions\" ... data-suggestion-kind=\"slash\" ... --meo-suggestion-selected-top: 0px; --meo-suggestion-selected-bottom: 28px;\">..." }
TimeoutError: Waiting failed: 1000ms exceeded
      at <anonymous> (scripts/test-slash-commands-production.ts:38:99)
```

Line 38 is the `closed()` helper (`waitForFunction(() => !document.querySelector('.meo-input-suggestions:not([hidden])'), { timeout: 1000 })`). It is called from line 685 of the final scenario:

```ts
await prepareCell('word '.repeat(50));
// textarea forced to height/max-height 32px, overflow-y auto
await page.keyboard.type('/b'); await open();                 // popup opens: passes
// textarea.scrollTop = 0
await closed();                                               // popup still visible: times out
```

The popup is open and correct for `/b` (four candidates: bold, bolditalic, subscript, linebreak). The text and the focused cell are also correct. The only thing wrong is that the menu is not dismissed after the cell textarea is scrolled so that the caret is out of view.

## What this is not

- Not CriticMarkup: the failure exists in `upstream/main` without any fork change.
- Not the merge: the fork's pre-merge code was not run, but the clean upstream tree fails the same way.
- Not a flaky timeout: five of five runs fail at the same line with the same state.
- Not the other 28 steps of the regression workflow: they pass on the fork (`test:quick`: 17 of 17, `regression`: 28 of 29).

## Open questions

- Whether this passes on the upstream author's machine. The expectation on line 685 (the menu hides when the caret scrolls out of a clamped cell) may depend on layout or timing that differs on this Windows build (Insider Preview 26340) or with these Chromium versions.
- Whether the menu is supposed to hide on `scroll` of the cell textarea or only on a later layout pass. The 1000 ms window in `closed()` may be too short, or the hide path may not run after a programmatic `scrollTop = 0`.
- Not tested: macOS, Linux, or a stable (non-Insider) Windows build.

## Workaround

Exclude this one script when running the regression workflow locally, or accept it as a known failure. The fork does not carry a patch.
