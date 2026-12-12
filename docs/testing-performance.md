# Performance investigation

Return to the [testing workflow](testing-workflow.md) for test selection and
[long-run authorization](testing-workflow.md#long-run-recommendation-and-authorization).
See [historical timings](#historical-timings) for previous measurements.

Start with a fixed revision and document, then measure cold startup separately
from settled interaction. Change one suspected source of work at a time. Keep
the document hash, viewport, font, runtime version, and profiling mode with the
results; CPU sampling changes timings and must not be mixed with unprofiled runs.

## Built Webview startup

For repeatable built-Webview loading measurements after a production build:

```powershell
bun scripts/benchmark-mode-loading.ts --confirm-long-run --rounds 5 --label candidate
```

For a focused Source startup investigation, add `--mode source --startup-only` and
select one production fixture with `--fixture ordinary` or `--fixture rich-heavy`.
This path imports the emitted production editor preload and startup HTML shell, then
records both the historical first-content sample and a stricter interactive sample
from the same animation-frame observations.  The interactive sample is admitted only
after the actual mode host, inherited `inert`/busy state, loading covers, and Preview
frame preparation have cleared; a pending side Preview does not block Source.  The
startup-only report is diagnostic and does not claim mode-transition or resource
completion coverage.  Keep matching build, browser, viewport, fixture hash, and
sampling settings when comparing revisions.  The helper contract is covered by
`bun scripts/test-mode-loading-readiness.ts`.

This uses the emitted ESM chunks and real Mermaid runtime, with a fresh browser
context and disabled HTTP cache for each Live, Source, and Preview startup.
Ordinary, many-line, rich-block, and prose-only Mermaid mention fixtures have
recorded hashes. Reports in
`.local/probes/mode-loading-*` include build hashes, browser/version/viewport,
navigation-to-ready-handshake, navigation-to-first-content-frame, and individual
mode transitions tagged by whether the destination has been visited. Use
`--fixture mention-only` to focus a follow-up sample. The Host render bridge
uses the real preview renderer; it does not model Extension Host activation, VS Code IPC, OS file-cache coldness, saved
reading-position restoration, or optional Source split preview. Rich-resource
completion is not the first-content metric. The run additionally checks that
Source does not request Mermaid code for documents without a diagram hint and
that rich fixtures eventually produce a real SVG after switching to Live.

Use `--preload-mermaid` only to reproduce the former broad word-match policy
for comparison; it is recorded in the report and is not the current production
policy. Compare matching fixtures, runtime, viewport, and sampling order without
concurrent tests. Report medians and sample ranges; a few repetitions do not
establish a reliable p95. Complement these Webview measurements with the native
probes below. This is a repeated performance campaign and requires explicit
long-run authorization.

## Saved modes and process restarts

For native saved-mode and process-restart coverage, build first and create a JSON
case with an absolute `document` path, `savedMode` and `expectedMode` (`live`, `source`, or
`preview`), plus boolean `optimization` and `restore` fields. For example:

```json
{"document":"C:/fixtures/ordinary.md","savedMode":"preview","expectedMode":"preview","optimization":false,"restore":true}
```

```powershell
pwsh -File scripts/benchmark-vscode-modes.ps1 -CaseFile <case.json> -CodePath <Code.exe> -ConfirmLongRun
```

The probe seeds the saved mode and reading position through the real UI, quits,
then restarts the same isolated profile. It checks initial mode, a same-process
reopen, and all six directed mode transitions with Source split preview disabled
and enabled. The large-document policy can override a saved mode with Source;
encode that expectation explicitly rather than counting it as a Live/Preview
startup. Split preview is intentionally session-only. When `restore` is false,
the seed still saves a non-top position before the measuring process disables
restoration. Non-scrollable documents are explicitly excluded from restoration
coverage; scrollable documents must produce both a non-top DOM position and a
non-top persisted position.

This uses a small companion development extension, because VS Code's extension
test runner uses in-memory storage and cannot prove cross-process persistence.
Each phase is bounded to 180 seconds. Reports retain seed and measurement results,
built entry/runtime hashes, document/driver hashes, runtime, viewport, font and
focus state. Failure reports and isolated seed storage snapshots remain available
for diagnosis. The seed waits five seconds outside measured intervals and Bun
checks scroll geometry and the copied SQLite state before measuring restore.
Seeding uses trusted wheel input. Restored position must still be away from the
top in the settled snapshot. Each Source transition also asserts the actual split
state, and fresh Webviews must start with split disabled.
Missing persisted state fails the setup instead of being counted as a restore
test. Source documents are never edited.

`launchToHarnessMs` and `launchToReadyMs` include VS Code and automation overhead;
`openToReadyMs` starts at `openWith`. Extension activation may have begun earlier
and its state at harness entry is recorded. OS file caches are not cleared. DOM
polling is not exact first-paint measurement, and content readiness does not mean
all diagrams/images have finished. `readingPositionReadyMs` only detects a move
away from the top for a previously scrolled document; exact semantic fidelity is
asserted separately by the production reading-position browser tests. Do not
infer whole-application speedups, foreground latency, installed-VSIX acceptance,
or reliable percentiles from one development-window sample. The launcher requests
Hidden, but Electron may show its own window; use the recorded focus/visibility
state rather than assuming it stayed hidden.

## Native startup and scrolling

For a short, read-only native Windows startup/scroll probe after building:

```powershell
pwsh -File scripts/benchmark-vscode-startup.ps1 -Document <absolute-markdown-path> -CodePath <absolute-Code.exe-path>
```

This opens an isolated hidden development window, measures immediate and settled
wheel scrolling, and stores JSON in `.local/probes/startup-*`. `openToEditorMs`
starts at the open command, after VS Code itself has started. Add `-Profile`
only to investigate CPU stacks. It never edits the input document. The timings
are comparative evidence, not hardware-independent pass/fail limits. This probe
uses a hidden window whose scheduling may differ from foreground use. It
does not measure native input latency or prove pixel-level scroll integrity;
use the existing input/viewport contracts for those checks.

For user-visible acceptance, obtain permission to occupy the foreground and add
`-Visible`. Compare only samples whose `foreground` values are true and whose
recorded viewport/font settings match. `-ExtensionPath` selects an independently
built baseline checkout. A single pair is indicative, not a stable improvement
percentage; repeated performance/endurance campaigns still require long-run
authorization. Do not run other tests alongside timing samples.

## Mode transitions and image decoding

For a short read-only mode-transition and image-decoding probe:

```powershell
pwsh -File scripts/benchmark-vscode-startup.ps1 -Scenario reading -Document <absolute-markdown-path> -CodePath <absolute-Code.exe-path> -ImageLine <one-based-source-line>
```

This visits Preview, Source, Live, Source, Preview, and Live once, and records the
document and build hashes in `.local/probes/reading-*`. `readyMs` ends when the
destination surface is ready and the transition cover is gone; it includes
automation overhead and does not wait for every image or diagram. `-ImageLine`
optionally selects the first image whose mapped source line matches, aligns its
source block with the top after a trusted interaction, and checks real decoding
separately from the placeholder. The image report records its bounds and visibility after decoding;
decoding success alone does not prove that late layout kept it in the viewport.
`-Profile` samples each transition separately and marks the run as profiled.
`-Trace` instead captures `reading.trace.json` from before `openWith` through all
six transitions, including CPU samples from newly created webview renderers. User Timing marks
identify editor detection and each transition's automation start/ready bounds.
The trace excludes VS Code process startup and Extension Host CPU stacks;
editor detection can lag actual mounting. Use it to attribute renderer work,
not as an exact first-paint measurement. Group trace CPU profiles by process and
profile ID before aggregating samples; a renderer can also have worker profiles.
The trace cannot be combined with the separate per-transition `-Profile` mode;
collect uninstrumented timings separately.
These single samples are diagnostic, not percentiles or endurance acceptance.
The same hidden-window, foreground-permission, and no-concurrent-test rules apply.

## Input and saving

For a short native input/save baseline on a disposable copy of a rich document:

```powershell
pwsh -File scripts/benchmark-vscode-startup.ps1 -Scenario interaction -Document <absolute-markdown-path> -CodePath <absolute-Code.exe-path>
```

This adds known edit targets to a copy inside the isolated workspace and measures
one prose, table, and Mermaid input/save action, followed by one delayed auto-save.
It checks the expected contents against both Host and disk and verifies the original
file is unchanged. The report remains under `.local/probes/interaction-*`. Input
latency ends after two animation frames following the native input event; this is
a scheduling proxy, not a physical display measurement. Save latency includes
the native save command and disk verification; auto-save includes the configured
one-second delay. Hidden windows remain diagnostic even if DOM focus is true.
`-Visible` requires foreground authorization, and `-Profile` is unavailable for
this scenario. A single sample per action establishes a baseline, not percentiles.

Add `-ColdInput` to observe the editor while `openWith` is still pending and
issue one trusted input at its default first-line-end caret immediately after
detection and focus, without the normal settling sleep or changing selection.
Direct DOM selection changes can race the editor's initial selection sync and
must not be used for this cold probe. It then scrolls once, switches Source →
Preview → Live, and performs the usual input/save checks, including that first
edit in the expected contents. Reports separate detection-to-command,
setup-to-input-event, input-to-two-frames, and command-to-result times.
Cold input also reports `inputToFirstFrameMs` and `betweenFramesMs`, whose sum
is `inputToPaintMs`. The split distinguishes waiting for the first frame callback
from subsequent work; neither callback proves that pixels reached the display.
Detection-to-command and setup-to-input-event include automation/setup overhead; editor detection can
lag mounting; this is not a measurement from the physical key press. Collecting
the result can wait behind later renderer tasks even when the two frames have
already occurred, so command-to-result must not be treated as input latency. The scroll
and switches follow that first input, so they do not represent independently
cold launches. This option is limited to `interaction` and remains a short
diagnostic, not an endurance run or a pixel-level scroll assertion.

Combine `-ColdInput -Trace` to write `interaction.trace.json` with CPU samples
and `meo-cold-setup`, `meo-cold-input`, `meo-cold-frame1`, and `meo-cold-frame2`
marks. Use this to attribute work between input and frames; tracing affects
timings, so collect untraced samples separately. This combination cannot use
`-Profile`.

## Resource lifetime

For one bounded native hide/return/close resource sample:

```powershell
pwsh -File scripts/benchmark-vscode-startup.ps1 -Scenario lifecycle -Document <absolute-markdown-path> -CodePath <absolute-Code.exe-path>
```

This opens the read-only rich document and one disposable plain control editor
in the same tab group, returns to the rich document, then closes its tab. It
records Host tab activity separately from Webview visibility, diagnostic timer
progress, buffered long tasks, runtime availability, and CDP heap/DOM counters.
Different Webview targets may share an isolate: heap samples are deduplicated
by isolate ID and must not be added once per target. These are not native/GPU
memory totals or leak evidence. No forced GC is performed; closing a tab checks
frame detachment, not immediate return of memory to the OS. The probe does not
exercise multiple rich documents or repeated open/close cycles.

`richOpenToEditorMs` and `controlOpenToEditorMs` end at automated editor detection;
`returnCommandMs` ends at the Host command completing, not at first paint.
The counters and timers themselves add overhead. Reports include document/build
hashes and environment information under `.local/probes/lifecycle-*`. The same
hidden-window and foreground-permission rules apply; Profile/Trace are rejected.
Use the reading trace separately for startup attribution, and collect timing
samples without concurrent tests. Repeated resource campaigns remain long runs.

After explicit authorization for a repeated resource investigation, use:

```powershell
pwsh -File scripts/benchmark-vscode-startup.ps1 -Scenario lifecycle -ResourceCampaign -ConfirmLongRun -Document <absolute-markdown-path> -ImagePath <absolute-local-image-path> -CodePath <absolute-Code.exe-path>
```

This bounded campaign runs eight rounds with three generated rich documents
(small SVG images, twelve flowcharts, and the supplied large image) plus a
retained plain control, at most four editors at once. All assets are local
copies in the isolated workspace. The supplied Markdown is hashed for provenance
and checked unchanged; the campaign renders generated fixtures, not that entire
document. It waits for real Preview SVG/image completion, records return command
latency, observes five seconds hidden and five seconds after closing each round,
and writes incremental `progress.json` alongside the final report. Input/save,
foreground paint latency, and full-document scroll integrity are not covered.

Windows process private bytes and working sets are sampled only for process IDs
reported by the isolated browser. Shared working sets must not be summed as unique
memory; heap samples remain deduplicated by isolate. A final forced-GC diagnostic
is labeled separately, after every normal round and timing measurement has ended.
It helps distinguish retained objects from delayed collection, but cannot prove
the absence of native/GPU leaks. Reserve about 10–15 minutes and do not run other
tests concurrently. This authorization does not imply a release or VM run.

## Diagram isolation

To isolate one diagram using the real runtime and production editor:

```shell
bun scripts/benchmark-mermaid-render.ts
bun scripts/benchmark-mermaid-render.ts <markdown-path> <opening-fence-line>
```

The default fixture has 40 edges. The optional document is read-only; only the
selected fenced Mermaid source is rendered. Reports record its hash, viewport,
cold render duration, long tasks, and whether Split reuses the cached SVG.
Initial editor work and individual diagram computation should be distinguished:
yielding can separate tasks without reducing total render time. Neither probe is
part of the quick or regression gate or a substitute for authorized repeated/endurance checks.

## Interaction and viewport budgets

For a narrow ordinary-document input, scroll, resource, and Live/Source baseline:

```shell
bun scripts/benchmark-large-document-production.ts --fixture ordinary
```

Keep the default full fixture matrix and endurance behind the existing long-run
authorization. Select additional scenarios from the actual changes: startup,
input, rendering, mode transitions, or native save scheduling. Optimize measured
bottlenecks and recheck adjacent behavior so work is not merely moved to the
next interaction. Preserve deterministic regression tests for excess work or
incorrect scheduling; do not turn noisy millisecond samples into CI assertions.

`bun scripts/test-scroll-style-budget.ts` drives trusted continuous wheel input
in Live, Source, Source + Preview and Preview with ordinary and actually optimized
large documents. It then brackets virtual-padding style mutations in a Chromium
trace and checks the number of restyled elements, excluding unrelated frames and
background tasks. Inline virtual-scroll geometry must not invalidate the whole
reading subtree through authored HTML color selectors. A second synchronous
probe replaces overview end markers and requires bounded style work without
restyling the line-number gutter. Its visibility comes from the existing line
number setting, not an editor-wide descendant query. It belongs to
`test:large-document-budget`; `--capture` also saves viewport screenshots under
`.local/scroll-style-budget/`. This bounded work check does not certify native
wheel-to-paint latency or whole-document scroll integrity. Authored HTML colors,
nested strong, links and headings remain covered by `test-html-styles-browser.ts`.

`bun scripts/test-viewport-syntax-highlighting.ts` also belongs to
`test:large-document-budget`. Besides exact mixed-language colors and the existing
physical viewport budget, it checks that accepted Live markers and link labels do
not allocate a duplicate syntax layer. Fine trusted wheels through an empty Live
palette must not submit palette-only view updates. Entering a link restores URL
colors from the current presentation even without a new parse; real typing,
Undo/Redo and Source/Live roundtrips retain text, focus and caret. Palette work
outside the physical band keeps its original budget.
Monotone trusted wheels additionally require each unchanged overlapping range to
be highlighted only once and retain its native line/token DOM. Reuse is valid
only for the same document, syntax tree and accepted Live exclusion set; input,
syntax publication and source reveal keep the existing invalidation checks.

## Historical timings

These figures were recorded before the workflow guide was split. Use the latest
comparable report to estimate the current candidate. They do not establish a pass
or set a timeout.

| Gate | Previous observation |
| --- | --- |
| Regression | Complete runs took 24–31 minutes. |
| Release | The baseline before execution optimizations was 55–105 minutes. Document supplements and native acceptance took additional time. |

See the [large-document policy evidence](large-document-policy-evidence.md) for fixture
dimensions, cold and warm measurements, and native-test boundaries.
