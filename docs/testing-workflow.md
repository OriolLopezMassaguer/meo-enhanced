# Testing workflow

This repository separates fast feedback from release confidence. The normal
repair loop stays narrow; broad and endurance runs are intentional events.

For daily development, start with [the repair loop](#daily-repair-loop) and
[document-scale coverage](#document-scale-coverage). For release execution, start with
[release acceptance sequence](#release-acceptance-sequence), then consult
[long-running gates](#long-running-gates). New tests follow
[adding or changing tests](#adding-or-changing-tests).

| Find a check | Reference |
| --- | --- |
| Commands, cost and scope | [Test tiers](#test-tiers) · [Light UI](#light-ui-changes) · [Targeted packs](#targeted-packs) · [Long-run authorization](#long-run-recommendation-and-authorization) |
| Editing, navigation and preferences | [Interaction checks](testing-interaction-contracts.md) · [Undo and redo](#shared-undoredo-acceptance) · [Auto-save](#auto-save-verification) |
| Rendering and layout | [Fonts, tables, HTML, diagrams, scrolling and startup](testing-rendering-contracts.md) |
| Ordinary and optimized documents | [Paired scenarios](testing-document-scale.md) · [Mermaid cold start](testing-document-scale.md#mermaid-cold-start) |
| Performance | [Investigation methods](testing-performance.md) · [Historical timings](testing-performance.md#historical-timings) |
| Coverage and maintenance | [Feature catalog](testing-feature-coverage.md) · [Catalog maintenance](#capability-catalog-maintenance) · [Commit checks](#validation-for-commits-and-merges) |
| Release execution | [Native environment](#native-acceptance-environment) · [Candidate evidence](#release-candidate-evidence) · [Handoff](#release-acceptance-handoff) |

## Daily repair loop

1. Reproduce the reported behavior with the smallest relevant contract.
2. While implementing, rerun that contract; resolve known failures before broadening.
3. For a coherent Light UI change, complete that path. For other behavior changes,
   run `bun run test:quick` once, plus contracts covering the actual affected behavior.
   Core success alone is not a feature completion certificate.
4. Select individual existing contracts for a local change. Use the complete
   `test:targeted` area pack when its whole scope is affected or the impact is unclear.
   Input, save, history, shared layout, Protocol and scheduling changes expand the
   related coverage; do not select only the cheapest happy path. Use
   [document-scale coverage](#document-scale-coverage) for affected editor behavior.
5. Build when checking generated assets or the actual host; keep the tested build
   fixed. Do not rebuild/reload F5 or run competing browser/stress jobs during
   timing and visual checks. Fix an environment failure and verify the affected
   checks; do not repeatedly retry unexplained failures until green.
6. Run `test:regression -- --confirm-long-run` or release only when its scope is
   warranted and authorized. The old broad quick matrix remains intact under
   regression and all its release coverage remains required.

The new quick entry uses fresh-source browser fixtures and core state contracts;
product builds, affected-feature tests and native acceptance remain distinct
requirements. The Source smoke covers ordinary and optimized rendering, while
mode and virtual-block checks protect representative interaction boundaries.
They cannot certify every feature or every long-document path.

For an unchanged candidate, retain relevant evidence with its command, parameters,
environment, input/build identity, result and logs. After a change, identify what
invalidated that evidence and retest the affected behavior. Report failures and
incomplete runs honestly; task IDs or passing counts alone cannot establish reuse.
Do not stitch a failed report into a passing gate with an ad-hoc tail script.
Focused repair results can close the affected release scope after documented
failure resolution and the [release applicability checks](#release-acceptance-sequence); they do not convert the
original failed report into a passed gate. A new full quick run is inexpensive
enough to prefer over building an incremental cache.

When an authorized release gate immediately follows repair, finish focused
regressions, freeze the candidate and run release; do not prepend quick or the
broad regression matrix. A real failure returns the task to diagnosis. Release
resume retains its strict input, artifact and log validation.

Before committing, inspect the installed hook. If it runs staged architecture and
Protocol checks, let that hook validate the final index before the commit is
created; do not routinely run the same staged check immediately beforehand.
If the hook is missing or omits those checks, run them explicitly. Keep the hook
and required staged privacy scan enabled; never substitute working-tree evidence
for the staged snapshot. A staging/content change invalidates earlier index checks.

### Browser readiness

Mode classes and mounted editor DOM alone do not establish interactive readiness.
For return-focus cases, admit the active editable host (non-inert, loading hidden)
before opening the panel, and retain immediate return assertions. Deliberate
pending-work cases must keep their unfinished work. Catalog rows can be rebuilt
as Host replies arrive; deliver selection through a stable native locator.

Browser fixtures must establish the state their assertions inspect. Reset an
inherited selection and fit a finite fixture before querying its complete reading
DOM; offscreen nodes may be virtualized. After a pointer release, wait for the
resulting presentation before reading its activity markers. For text-boundary
clicks, use integer coordinates inside the first half of the visible glyph rather
than a fractional edge that can round into hidden syntax. Inject command failures
into document-changing transactions so unrelated UI effects cannot consume them.
When positioning a popup after typing, use a native wheel gesture and verify the
actual anchor position before testing its edge layout. Assigning `scrollTop`
alone does not signal a new user scroll and can compete with input retention.
For native cell/control activation, use measured client coordinates and a complete
press/release pair; direct `focus()` or a zero-coordinate synthetic press does not
establish the accepted table target. Test default scrolling with trusted wheel
input and native motion settlement, retaining the original distance and continuity
assertions. Synthetic wheel events have no browser default scroll action.
First-visible-content sampling excludes frames behind an opaque loading cover;
continue sampling through cover removal and final presentation readiness, and
retain the same geometry bounds for every frame that actually exposes content.

## Test tiers

Check [long-run authorization](#long-run-recommendation-and-authorization) before using a guarded command.

| Tier | Use it when | Expected time | Command |
| --- | --- | --- | --- |
| Light UI | Copy, existing icon replacements, or local visual style changes meet the boundary below | Build plus a scoped smoke pass | `bun run test:ui-light` |
| Quick | A coherent behavior change needs core feedback, alongside affected-feature checks | Bounded core; use the latest report for measured time | `bun run test:quick` |
| Regression | Specific accumulated or shared-mechanism risk warrants the former broad quick matrix | See [measured runs](testing-performance.md#historical-timings) | `bun run test:regression -- --confirm-long-run` |
| Targeted | A complete affected-area pack is warranted; individual contracts may be selected for narrower changes | Area dependent; inspect the plan and recent timings | `bun run test:targeted -- <area>` |
| Release | A release candidate or separately authorized cross-cutting risk needs the complete gate | See [baseline](testing-performance.md#historical-timings) and budget separately for document supplements and native acceptance | `bun run test:release -- --confirm-long-run` |
| Large document | A shorter production-like document stress pass is specifically needed | About 1–3 minutes | `bun run test:large-document -- <document> --confirm-long-run` |
| Endurance | Full-document edit, undo/redo, cursor, and viewport stress is specifically needed | About 20–35 minutes per run | `bun run test:endurance -- <document> --confirm-long-run` |

## Validation for commits and merges

Select validation by behavioral scope and risk. An ordinary feature/fix commit
or merge into `main` uses core quick checks plus affected-feature contracts and applicable type,
build, privacy and staged architecture/Protocol checks. Reuse evidence that
still covers the same candidate; a fast-forward merge does not require another
run. Conflict resolution or integration changes require checking the affected
scope. Ordinary completion needs no waiver from the full long-running suite.

Full long-running validation primarily supports release acceptance. Outside
release work, recommend it only when specific cross-cutting, Protocol,
persistence/migration or accumulated interaction risks expose gaps in the
existing checks. State those gaps, scope and duration and obtain current-task
authorization. A commit, merge, completed feature or milestone alone does not
promote validation to the release tier; release coverage remains unchanged.

## Light UI changes

Use this path only for copy, replacing an existing icon, or local visual styling.
The diff must preserve interaction behavior, Protocol, persistence, configuration
structure, and other high-risk logic. Changes to event handling, focus, keyboard
routing, input, state, theme derivation, or multiple interactions use the normal
quick and relevant targeted checks. When the boundary is unclear, use that path.

Completion requires:

1. A build or type check appropriate to the changed files. `bun run test:ui-light`
   builds the Webview; its success reports automated build evidence only.
2. One focused visual smoke of the changed control in Chinese/English and
   light/dark appearances. Check legibility, wrapping, clipping, overlap, and
   the relevant hover/focus states; include a narrow view when layout is affected.
3. A functional smoke of the affected entry or control, observing its actual
   outcome, such as opening and closing the intended Settings window.
4. Update existing expectations affected by the copy/icon change and run the
   relevant contract when needed. Simple copy does not need new mirror tests.

Use the existing preview/browser path and retain screenshots plus the observed
action results. Report build and smoke evidence separately; running the command
alone does not complete this path. Reuse evidence that still covers the current
diff instead of rebuilding or repeating unchanged checks. This path does not
automatically run unrelated history, table, scrolling, or broad regression packs.
Behavior changes and accumulated interaction risk still require quick/targeted
checks. Release coverage, long-run authorization, privacy and commit Hook checks
retain their existing requirements.

`scripts/test-outline-colors-production.ts` also samples compositor pixels in
reserved native scrollbar gutters. Short and overflowing documents cover Live,
Source, split/full Preview, left/right fixed/floating outlines, built-in presets
and opposite Preview appearances. The empty gutter must match its own content
surface; computed track colors alone cannot detect an iframe carrier mismatch.
Floating outline shadows are excluded from adjacent document-edge samples.

## Long-run recommendation and authorization

The agent owns the decision to recommend a long run; the user does not need to
remember the tiers or commands. Recommend the appropriate run proactively when
the work reaches one of these boundaries:

- **Broad regression:** shared mechanisms or accumulated interactions exceed focused
  checks; explain the missing coverage before requesting the preserved full matrix.
- **Release:** a release candidate needs acceptance, or specific broad
  cross-cutting risks exceed the coverage of normal quick/targeted checks.
- **Large document:** a shorter production benchmark, sampled strict UAT, and
  live-scroll integrity pass are enough to assess document-scale risk.
- **Endurance:** undo/redo, cursor, viewport, tables, or rendered-block editing
  has changed substantially, regressed repeatedly, or is ready for final UAT.
- **Clean-environment/VM validation:** a concrete environment risk cannot be
  resolved by isolated host acceptance; apply [native acceptance environment](#native-acceptance-environment).

Every recommendation must state the test type, why it is warranted, its scope,
and its expected duration. Broad regression, release, endurance, full browser matrices, repeated
stress runs, and full-document sweeps wait for explicit user authorization
in the current task. VM validation follows the authorization rules in
[native acceptance environment](#native-acceptance-environment), including any applicable
standing authorization. A generic request to fix, build, test, commit, or merge
is not authorization. The confirmation flag records an intentional invocation;
it is not a substitute for asking. `--dry-run` is always safe and prints the
exact commands without running them.

## Document-scale coverage

For changes to input, rendering, geometry, scrolling, focus, history, mode changes
or asynchronous resources, record the affected behavior and its relevant scale
paths before implementation. Extend the owning regression rather than adding an
unrelated large-file stress run at the end:

- Pair the same operation in an ordinary document and a document that activates
  the affected optimization. Assert the production policy assessment and, where
  observable, the actual renderer/request/work path. A fixture named `large` or a
  byte count alone does not prove the path ran. Existing Source first-paint and
  HTML-style checks demonstrate both policy and runtime witnesses.
- When changing an admission policy, cover both sides of its threshold and growth
  into the optimized path. Include short complex documents or a giant single block
  when those trigger a distinct branch; length is not the only dimension.
- For affected scheduling/lifecycle code, exercise cold startup before results are
  ready, delayed Worker/resource completion, and offscreen removal/remount or a
  deep-document target. Select the relevant branches, not a Cartesian product of
  every theme, language, size and mode. Preserve meaningful negative controls.
- Assert the same intended text, operation result, selection, undo/redo and saved
  contents on both paths. For presentation changes also observe intermediate
  frames, unchanged node identity, reading anchors and bounded work, as applicable.
  Intentional startup preference/loading differences are explicit policy, not
  permission for optimized paths to lose editing semantics.

Completion identifies the behavior, owning commands, tested scale/path and
lifecycle witnesses, results and any remaining gap. Quick passing is insufficient
when a relevant long-document path is untested. Ordinary bounded scale contracts
belong to focused development testing; full traversals, repeated stress and
endurance keep their existing long-run authorization. Register new tests through
[adding or changing tests](#adding-or-changing-tests) and preserve full release
ownership of mandatory regressions.

The [paired scenarios](testing-document-scale.md) document the affected production
paths, including [cold Mermaid rendering](testing-document-scale.md#mermaid-cold-start).
For measurements, use the [performance guide](testing-performance.md).

## Shared undo/redo acceptance

Document-changing acceptance cases include the action, Undo and Redo. Checking
restored text or a visible final caret alone is insufficient: assert the exact
directed selection (including the primary range), native focus owner and native
cell range, semantic source target, history grouping and subsequent editability.
Observe intermediate frames through the owning feature's ready boundary and
quiet-time publication. A visible target retains the reading viewport; an
offscreen target gets one minimal reveal, without a jump-and-return. Unchanged
presentation, menu-shell geometry and newer input/navigation ownership remain
part of the same acceptance contract.

`scripts/history-interaction-contract.ts` provides common continuous assertions
and requires a successful Undo/Redo receipt for every declared case. Its negative
controls reject transient scrolling, source/presentation replacement, lost
logical/native ranges, wrong focus, missing observation and missing receipts.
After the replayed text is accepted, every observed frame must already carry
its expected document selection and native caret; a later correct final frame
does not clear an intermediate wrong-line selection.
Start logical-selection observations at the ViewUpdate that accepts the native
Undo/Redo transaction, and inspect that update's final state. Configuration and
preparation updates can still carry the earlier document/selection; individual
subtransactions in one atomic native-plus-semantic batch are not separately
published states. Observe every subsequent accepted update and rendered frame,
including a newer input taking ownership while presentation is still pending.
`test-command-history-production.ts` applies it to the shared inline-format
catalogue in Live/Source and actual ordinary/optimized Worker paths, including
compositor frames. Its `--text-only` subset covers task and paragraph input,
deletion and multiline edits after a nonhistorical selection move, through
both keyboard and toolbar history. `test-live-command-presentation.ts --table-history-only`
applies it to every production table command, including pending native input;
the checkbox path also preserves a selected task-body range. Sample the source
at the actual command boundary: pending native input can belong to the same
atomic transaction, so its unconfirmed DOM value is not an Undo expectation.
These focused contracts belong to the targeted history and release browser gates.
`test-navigation-reveal-production.ts` also checks logical and native caret
positions in every accepted-history frame for offscreen and visible-edge targets,
alongside its continuous scroll and compositor assertions.

The history contract has explicit cross-surface cases for interactions that can
look correct only in their final text. `test-search-replace-history-production.ts`
replays Source and optimized Live replacement, including the next full match far
outside the changed range and transitions across a table boundary. Each replace
is one isolated history entry; Undo and Redo must restore the accepted search
selection, direction, owning surface and host text without a second scan or a
changed-range caret taking focus first. `test-pending-table-mode-history-production.ts`
commits a pending native cell before an immediate Live → Source switch, retains
backward selection direction, proves the mode switch adds no history item, and
checks every accepted Undo/Redo frame before allowing the next Source key.
`test-clipboard-history-production.ts` covers HTML paste, large optimized
multi-selection paste and multi-selection cut. It checks primary-range identity,
range direction, literal text, host synchronization, and the first edit after
Redo. These browser contracts use synthetic ClipboardEvent/DataTransfer for the
Webview boundary; they do not replace native system-clipboard acceptance.

Close and reload recovery has a separate ordering contract. The document-session
and pending-draft suites establish one coordinator-owned receipt order for start,
local input, host revisions and terminal close, and keep recovery idempotent. A
stale non-overlapping host revision may be rebased, while an overlapping revision
remains an explicit conflict: external text stays unchanged and the local draft
remains available for a deliberate recovery path. The relevant contracts are
`test-document-session-application.ts`, `test-document-session-webview-adapter.ts`,
`test-draft-recovery-transport.ts` and `test-pending-draft-recovery.ts`; their
status must be checked against the final candidate because a model change
invalidates earlier adapter evidence.
Confirmed native table input must publish a recovery-only projection before the
normal commit debounce; it must not add a Host edit or Undo entry at that point.
The basic-capability production matrix checks ordinary and large documents,
multiple successive inputs, lost terminal IPC, page removal, external disjoint
and conflicting revisions, and subsequent real Undo/Redo. The transfer-budget
suite keeps repeated projection updates incremental and checks that their
validation cache ends with the active projection.
Normal shutdown captures the existing Host recovery owner's unsettled candidates
once, without per-input file writes. The shutdown-storage unit contract checks
actual final/temporary files, failed rename and cleanup, unreadable evidence,
concurrent startup recovery, and release of settled owners. Startup opens
independent recovery copies rather than replacing the original document.
Same-page ready retries and replacement Webview pages are distinct lifecycle
events. Ready, Init and draft-recovery traffic carry the page identity: only
the matching Init may bootstrap a page, and a replacement page starts its own
receipt sequence after the previous recovery candidate is settled. The Host's
settlement token remains separate from that public per-page sequence. Delayed
old-page input must not overwrite a new page, and an old disk-reload presentation
acknowledgement must not discard a new page's candidate. Keep the ordinary input
compact-transfer budget and retry/close failure boundaries in the owning suites.

`scripts/history-acceptance-coverage.ts` requires every public editor command to
declare its edit, contextual, neutral, replay or persistence semantics and owning
behavioral suites. Adding a command without a route fails the workflow check.
This registry proves routing, not executed behavior. Existing component suites
still own rich blocks, clipboard, search, structural input, cancellation and
mixed histories; a registry row or one round trip cannot replace that evidence.
Navigation, copying, view changes and saving must not add document Undo entries;
any pre-existing pending edit retains its separately defined commit boundary.

Release readiness requires the affected features' history evidence at both
document scales, plus the existing native/endurance and artifact gates. Focused
repair passes do not turn a previous artifact or historical release report into
evidence for a changed candidate. This contract reduces repeated omissions; it
does not claim exhaustive coverage of all possible interaction sequences.

### Word editing and deletion history

`bun run test:chinese-word-navigation` covers Source/Live Chinese words, keyboard
and double-click dragging, native non-Chinese command parity, IME preedit,
read-only/native input ownership, bounded segmentation and macOS key fixtures.
`bun run test:word-deletion-history` pairs ordinary and actual optimized Worker
paths in both modes for character/word deletion, reversed and multiple selections,
and the primary range. Its shared continuous observer checks exact logical/native
selections, focus and viewport in each accepted Undo/Redo frame; subsequent input
must reach the exact Host source. Both contracts run in the targeted history and
default browser suites. Browser IME/platform fixtures do not certify native OS
candidate windows or macOS itself.
Installed Windows acceptance also exercises real OS Ctrl+Left/Right,
Ctrl+Shift+Left/Right and Ctrl+Backspace/Delete on ordinary and optimized
documents. Require complete trusted press/release delivery to the owned editor,
exact text/directed selection through Undo/Redo, the next input and a stable
reading viewport. Restore the disposable document on failure as well as success;
browser-protocol key synthesis does not establish this OS boundary.

## Auto-save verification

Auto-save concurrency is part of `bun run test:quick` and the broad regression. The focused save checks are:

```shell
bun scripts/test-document-auto-save-concurrency.ts
bun scripts/test-document-save-flush-webview-adapter.ts
bun scripts/test-vscode-document-save-lifecycle-adapter.ts
bun scripts/test-panel-session-native-save-flush.ts
bun scripts/test-native-save-table-flush.ts
```

For native VS Code acceptance, use an isolated development profile and disposable
Markdown files. Check `files.autoSave` with `afterDelay` (1000 ms),
`onFocusChange` (switch to another editor), and `onWindowChange` (leave the VS Code
window). Verify Live and Source input, a table cell without leaving the cell,
continued input during save, and reopening the saved file. Compare disk contents
with the editor and verify focus/history are preserved; a simulated save event
alone does not validate the platform's focus or auto-save scheduling.

The transient-input browser check also covers input arriving during snapshot
collection, Live/Source IME confirmation and cancellation, table-cell IME after
pending ordinary input, and Mermaid/math embedded input. During composition,
saving must preserve the candidate and save only confirmed text; after confirmation,
the final characters must reach disk. Include a short delay (100 ms), switching
auto-save off and back on, manual save, and a clean external file update in native
acceptance. Keep failure checks for rejected applies, mismatched text, timeout,
and closing the editor: a warning must not be suppressed when input is unconfirmed.

## Targeted packs

```shell
bun run test:targeted -- history
bun run test:targeted -- table
bun run test:targeted -- rendered
bun run test:targeted -- appearance
bun run test:targeted -- search
bun run test:targeted -- viewport
bun run test:targeted -- changes
```

Choose only areas affected by the change. Several areas may be run one after
another for a cross-cutting fix; the workflow never escalates itself to the
full suite.

For a sampled real-document UAT, use:

```shell
bun run test:targeted -- uat path/to/document.md
```

The sample performs eight representative edits with undo/redo, then checks the
real Webview shell during first-pass outline navigation and bidirectional
scrolling. It treats every soft viewport finding as a failure. This is the
regular substitute for the full document sweep, not a release claim.

## Test maintenance

### Adding or changing tests

Agents complete this procedure whenever they add, move or change a test or its
workflow registration, without waiting for the user to request it:

1. State the behavior that needs protection and select the smallest existing
   suite that owns it. Prefer a focused contract; use a browser, native host or
   endurance scenario when that environment is needed to expose the failure.
2. Put runnable tests under `scripts/` using `test-*.ts`, `.tsx`, `.js`, `.mjs`,
   `.cjs` or `.ps1`. Connect routine regressions to the appropriate release suite.
   Imported helpers belong to their reachable caller; browser `test-*-entry.ts`
   fixtures must be explicitly referenced by a reachable owner. A filename alone
   is not registration. Keep nonliteral fixture construction explicitly registered
   or change it to an auditable reference.
   The [script type check](../scripts/check-script-types.ts) includes TypeScript
   entries in the unit suite and quick plan automatically. Other test groups
   join through [the scripts configuration](../scripts/tsconfig.json).
3. For supplementary targeted, native or endurance checks, add an exact entry in
   `scripts/test-inventory.json` with the classification, invocation and reason
   for separate execution. Preserve existing release coverage. An exception is
   a reviewable testing decision, not a way to waive a failing regression. The
   initial supplementary entries record existing practice; they do not claim
   those checks have passed or that their behavior is covered by another test.
   Register every runnable script exactly once under `resources.process` or
   `resources.exclusive`, including separately run checks. Helpers inherit their
   runnable owner's placement. Choose exclusive whenever isolation is uncertain;
   a script name or a fast local run is not evidence that parallel execution is safe.
   The inventory rejects missing/stale/duplicate resource declarations and known
   browser/desktop dependencies in process-only tests, including shared helpers.
   This static guard is conservative and does not replace reviewing dynamic
   subprocesses, shared output paths and external state.
4. Run `bun run test:inventory`, then the smallest relevant behavioral tests.
   The inventory check discovers nonignored untracked files too. It verifies
   reachable tests, helpers, separate-test registrations and every `test:` alias.
   Same runtime, arguments and environment count as the same invocation. Exact
   intentional repeat counts need a reason; stale registrations also fail. The
   existing repeat allowances describe overlapping suite ownership; a guarded
   release records each occurrence while executing the identical invocation once.
5. In the change summary, identify the added/changed tests, their suite or
   separate classification, the behavior protected, why costly execution is
   necessary, and measured time when available. Use the next natural run's timing
   report when no representative timing exists; do not start a long acceptance
   run merely to fill this field. Timing informs optimization and never skips a
   required test automatically.

New tests join the smallest owning suite. Quick membership needs a distinct core
benefit and a measured cost; keep full matrices in their owning area/release suites,
and do not repeat them in an endurance preflight by habit. Keep actual input/frame observation and negative
controls when optimizing a costly test. Separate environments or fewer samples
require an explicit coverage argument; runtime targets never waive checks.

CI runs inventory validation and its small contract tests before typechecking
and building. Every guarded workflow checks registration before launching work,
including dry runs. Architecture checking also invokes inventory validation;
`bun run architecture:check:staged` reads the package scripts, workflow policy,
test files, capability catalog/references and registrations from the Git index. The existing main-checkout
pre-commit hook therefore rejects a staged omission even if the working copy
contains an unstaged fix. Other checkouts must run that staged command as part
of their commit checks; CI provides the repository-wide fallback.

This check reads source and constructs plans; it never runs the product tests,
opens a browser or starts VS Code. It cannot assess assertion quality, semantic
overlap or whether a separate-test reason is justified; review must assess those
decisions. It does not enforce Git hosting branch protection settings.

### Capability catalog maintenance

[The feature coverage catalog](testing-feature-coverage.md) is the single source
of user-facing capability expectations and their test/native/manual boundaries.
Update the affected rows when adding, changing or removing behavior, including
capabilities without a public command or setting. Shared history and document-scale
contracts continue to apply; avoid duplicating those matrices in every row.

Inventory validation checks missing and obsolete public IDs, duplicate rows,
local file references, and test membership in release or an explicitly registered
native gate. It reads the catalog and linked files from the same working/index
snapshot as the test registrations. Manual-only rows remain valid: a sample
document or a registered native command does not establish successful execution.

Generate a derived JSON catalog without running tests:

```powershell
bun run capabilities:report
bun run capabilities:report --report .local/test-runs/<run-id>/report.json
```

`--report` may be repeated to retain observations from several explicitly selected
workflow reports. The summary preserves each actual command's arguments,
environment and recorded result, report candidate/status, and log integrity.
Extra-argument invocations remain visible as that invocation; they never imply
that the complete script or capability passed. Reused, incomplete, failed and
invalidated observations remain distinguishable. Keep generated output in `.local/`
and preserve the original reports and logs unchanged.

This is historical evidence indexing, not a current-candidate acceptance verdict
or an automatic resume/cache system. Existing non-release reports lack complete
input fingerprints, and HEAD alone cannot establish unchanged working content or
native environment. Confirm applicability and all documented native/manual
boundaries through the existing acceptance process. Catalog updates and summaries
do not authorize or start long-running workflows.

## Release acceptance sequence

After release authorization, pass the chosen disposable document to
`bun run test:release -- <document> --confirm-long-run` when the acceptance scope
requires the full font sweep and endurance. This keeps their complete coverage
in one report and shares identical preflight results. Final installed-VSIX
and native desktop acceptance remain required separately for their applicable scope.
Choose their environment using [native acceptance environment](#native-acceptance-environment)
before preparing a host profile or VM.

After pushing a candidate for release, read the completed `CI checks` run for that
exact commit. Both Ubuntu and Windows jobs, including their final package checks,
must pass before creating the GitHub Release or uploading to Marketplace. A
successful push, local Windows acceptance or a passing build does not cover an
unresolved failure or a skipped package check on the other platform.

Use the [evidence checklist and native continuation tools](release-acceptance-tools.md)
to prepare per-check reuse decisions, parse native owners before setup, and retain
one native checkpoint instead of cloning temporary continuation scripts. Their
reports support this sequence; they do not replace its coverage or approval rules.

Acceptance has one executor and a recorded candidate. Keep a small ledger of
required behaviors, commands, artifact/environment identities, results and unresolved
failures. The ledger coordinates work; it does not replace the runner's report.
Follow these steps when starting acceptance, resuming a failed attempt, or handing
the candidate to another agent:

1. **Scope and evidence.** Compare with the last published version, map affected
   behaviors and scale paths to checks, and inspect prior failures before starting.
   Check each reusable result against product/build contents, test and shared
   fixtures, arguments/document scale, dependencies, relevant environment and
   complete logs. A failed report retains valid passing items when those inputs
   still match; preserve its failed status and replace only resolved failures
   with new applicable evidence. Commit changes or a reboot alone do not decide reuse.
   Separate setup, diagnosis, focused regression, full-gate and packaging time in
   the estimate. An estimate for a clean run is not a deadline for fixing defects.
2. **Prove the required environment early.** Before expensive checks, run the
   smallest probe for each required driver capability: target identification,
   input delivery, actual viewport changes, observation and cleanup. For installed
   checks use a prospective VSIX and isolated normal VS Code installation. Record
   the selected [native environment](#native-acceptance-environment) and its actual
   capabilities. Successful enumeration, attachment or a command return is not
   proof that a click, key, drag or OS interaction reached the intended surface.
   Record the required environment for each wall-clock gate before execution.
   Identify results from additional diagnostic environments separately.
   If a diagnostic environment fails, use the published package as a same-environment
   control and check the affected installed behavior before classifying the result.
   If those checks establish a deployment risk, record the evidence and the required
   environment coverage for that risk.
   If a required capability fails, record its boundary, investigate a supported
   alternative with a specific hypothesis, and continue independent work. Repeating
   the same failed setup or an unrelated full gate cannot clear that boundary.
3. **Collect unknown failures once.** When coverage is broad or earlier execution
   stopped before independent checks, use the existing authorized release runner's
   failure census to expose those checks together. Preserve its frozen candidate
   and every result. A valid complete passing invocation can serve as final
   evidence; do not repeat it solely because it began as a census. Failed base
   stages continue to block font/endurance supplements in that combined runner
   as documented below. This is an execution guard, not a dependency claim for
   every independent check: an authorized independent requirement may proceed
   once its real prerequisites are confirmed. Preserve the failed report and
   the runner guard; do not use another entry to disguise that run as passed.
4. **Concentrate repairs.** Classify failures as product behavior, fixture/driver,
   or environment issues using observable evidence. Group common causes, reproduce
   them with a bounded scenario, and verify repairs with affected neighbors before
   expanding. Test input must reach the intended ready surface; deliberate cold,
   pending-work and first-visible-frame scenarios retain their original timing.
   A blanket delay or wait added everywhere can hide a product regression. Preserve
   thresholds, negative controls, real gestures and intermediate-frame assertions.
   A later green run alone does not explain an earlier failure. Give each
   investigation one hypothesis, a smallest discriminating action, an estimate
   and an end condition. After two attempts yield no discriminating information,
   stop that route, retain any blocker and continue independent required checks.
   Use the [acceptance summary](release-acceptance-tools.md#resolve-failures-and-read-the-summary)
   to queue formal failures for repair. The executor owns routine repairs and
   focused reruns. Record a formal blocker after attempted resolution fails or
   a specific prerequisite prevents repair. State the next action and identify
   any step that genuinely requires the user.
5. **Check coverage readiness.** Every known failure has an evidenced disposition,
   necessary fixes and affected regressions are complete, and remaining required
   native checks have a proven execution path. Unresolved input/data-integrity
   anomalies remain open. Record changed files, closed failures, residual gaps and
   the commands for remaining gaps before freezing a clean candidate. No required
   gap may be waived to meet a runtime target. Tool generalization is separate
   from release readiness once the required behavior has sufficient evidence.
   Apply the [known-defect register](known-defects.md) within its recorded scope.
   Record any acceptance alongside the original failure and its comparison
   evidence. Preserve the runner's failure status, assertions and resume guards.
6. **Complete coverage and close evidence.** Run uncovered or invalidated checks
   with their original scope and thresholds. Use the guarded complete release
   entry when evidence cannot be shown applicable or integration risk requires it,
   including the document for full font/endurance coverage. Otherwise summarize
   individually verified evidence in the existing acceptance report and coverage
   ledger, with independent review of completeness. Keep that conclusion distinct
   from a successful complete runner invocation; preserve all original reports
   and resume guards. Avoid prepending quick or broad regression. Complete installed/native
   evidence against the same final package and verify archive/installed identities.
   After a new failure, keep the failed report and return to concentrated diagnosis;
   record the cause, repair, neighboring coverage and remaining unknowns before
   choosing the next invocation within the task's existing scope. A whole-gate
   rerun needs an explicit coverage or invalidation reason. Conservative resume
   still rejects changed inputs and recorded failures.
7. **Report the release decision.** At completion or a blocked handoff, use the
   [release acceptance handoff](#release-acceptance-handoff) in the final reply
   and at the top of the acceptance report.

### Release acceptance handoff

Lead with an explicit verdict and the candidate version and commit. Use
**达到发布标准（本地验收通过）。** when every required acceptance gate has
applicable passing evidence or a disposition within the documented known-defect
scope. Use **未达到发布标准。** when any required gate lacks that evidence or
disposition. Bind the verdict to the exact candidate and verified VSIX.

- State the local acceptance blockers in plain language. Say **无** when there
  are none. For each blocker, give the failed or missing check, the affected
  behavior or risk, and the next action. Identify any action the user needs to
  take. Preserve passed, failed, blocked, and not-run scopes in the report, with
  the reason for each remaining required gap.
- State any known limitations and unverified scenarios and their impact on the
  verdict. Include the key passing evidence in the reply and link to the detailed
  report, release notes, and verified VSIX when available. Record the artifact
  SHA-256 and cleanup in the report.
- State whether formal publication can proceed now. Report the required Windows
  and Ubuntu CI result for the exact release commit and any pending publication
  authorization separately from the local acceptance verdict.

Close each acceptance issue with one disposition. Split a check into its
affected scenarios when they have different outcomes.

- **已解决** — Applicable passing evidence closes the issue.
- **未解决，已知缺陷** — Cite the register entry and say whether the current
  candidate satisfies its fixed baseline and required behavior.
- **未解决，建议作为已知缺陷保留** — State the proposed scope and the evidence
  still needed for registration and acceptance.
- **无法解决** — State why further work within the investigation budget lacks a
  verifiable short-term repair, or identify the unmet prerequisite. Explain what
  was tried, why work should stop, and what would justify resuming it.

For registered and proposed known defects, give the affected scenario, sample
count, failure count, threshold, worst result and amount over the threshold
where measured. Include the applicable fixed reference, likely user impact and
remaining uncertainty. Treat the observed counts as sample results and identify
missing comparisons or behavior evidence explicitly.

For every issue record its evidence and whether it blocks the release. Give
the handoff a recommendation and the first concrete next action or a reason to
stop, with an owner for each remaining issue. The executor completes authorized
actions within scope and hands back only decisions, permissions or operations
that require the user. Keep original results and apply the existing gates.

### Continue until acceptance is complete

For unattended acceptance, authorization covers continuous execution to the final
verified VSIX, complete coverage conclusion, release notes and stated limitations.
Prove required application permissions and native capabilities early, before
expensive work. A stage result or a failed controller is progress to interpret,
not a final handoff: read its authoritative checkpoint, diagnose ordinary failures,
repair within scope and continue the remaining requirements. Keep one responsible
executor across continuations; do not wait for another stage approval or a reviewer
when the executor can complete the authorized self-check. A fixed completion time
is not a reason to waive evidence. If a genuine human dependency remains, finish
unaffected work and hand back the exact blocker and executable resume point; do
not imply background work is continuing after execution has stopped.

The executor owns progress through all required coverage, necessary repairs,
affected validation and final evidence. Finishing a stage, encountering an
ordinary failure, exhausting one input route or ending a chat turn does not
complete acceptance. Diagnose and repair, choose a supported discriminating
alternative or continue independent required work within existing authorization.
If a real capability or human dependency blocks progress, state the exact error
and smallest executable request promptly, retain the unfinished scope and resume
point, and continue unaffected work. A handoff document alone does not close it.
The two-attempt limit stops an uninformative route, not the overall objective;
do not replace useful progress with repeated checks just to appear active.
A coordinator may review in parallel and correct deviations. Its availability,
reply or stage approval adds no dependency to the executor's authorized work or
complete self-check and delivery. Keep the behavioral evidence requirements
independent of a particular input tool; a supported equivalent method may satisfy
them, while a missing OS boundary remains open until actually verified.

Native acceptance defaults to repeatable scripts and official CLI/application
interfaces. Computer use is an optional diagnostic or narrowly justified system
boundary tool, not a universal prerequisite. A supported script can replace an
interactive step only when it supplies the same behavioral evidence. Browser
composition, application commands and actual OS input establish different scopes;
keep that distinction in the result. An unavailable necessary OS boundary remains
a release gap until equivalent evidence exists. VM selection and authorization
remain governed by the native-environment policy.

Cancelling computer use pauses the cancelled operation. Do not resume it through
another interface or driver without renewed authorization. Continue other
independent work already authorized by the task; cancellation is not a request
to stop the entire acceptance or to restart/unlock the user's desktop.

Save As destination input requires the active, visible frame and an exposed,
interactive editor. A removed preload toolbar and existing text are insufficient:
the delayed loading shell can be visible while its editor remains inert.
`test-save-as-view-state-browser.ts` holds that existing presentation boundary and
checks immediate first input and exact protocol Host text after readiness. Keep
the unready/ready contrast and native Host/disk assertions; do not mask lost first
characters with a fixed quiet wait or retransmission. A controlled fixture defect
does not retrospectively identify an unrecorded native failure's unique cause.

Keep native driver actions and observations separate: name the owning window/frame,
record actual event target and complete press/release delivery, observe geometry
and document effects, and restore temporary state even on failure. Check the
observer itself with a known event before trusting absence/count assertions.
The installed sidebar owner separately admits the focused, interactive document
created in a new native split, using the existing 120-second native startup
boundary. Record that cold admission time; do not charge an uninitialized Webview
to the subsequent 15-second outline-publication wait. Its 30-second large-document
check and 10-second 20,000-heading expansion budget remain unchanged. This admission
is not a cold-start performance claim or permission to delay deliberate first-frame
or pending-work tests.
The outline row contract also requires bulk enumeration to leave hover and
navigation metadata unresolved. Native hover/open resolution must preserve labels,
accessibility, displayed snapshot targets and immediate language changes.
Explicit expansion resets native row identities while reusing unchanged heading
nodes and snapshot targets, including all 20,000 headings.
The native owner records DOM expansion completion separately from observation
lag; the existing end-to-end 10-second budget still decides the result.
Its full scenario resets view locations in the disposable profile before testing
the Explorer-to-standalone move; the restart/restore scenario retains saved layout.
The native launcher's full-phase process guard allows 360 seconds for that
admission and all checks together; its restore phase keeps the 120-second guard.
Native automatic-save endurance inserts each Source sample as one real text
input before checking one Undo and Redo. Per-key arrival gaps can legitimately
split typing into several history groups. Live-cell per-character input, real
save events, focus, exact Host/disk, all 60 rounds and the existing save deadlines
remain required.
For a Windows left-Alt requirement, require trusted `AltLeft` events with location
`1`; a tool's `Alt_L` label can still deliver generic Alt with an empty code and
location `0`. Probe that boundary before the scenario. An input-tool access error
does not by itself establish that the user's desktop is locked or disconnected.
For layout scenarios, specify the required actual viewport and behavior rather
than depending on a driver's arbitrary outer-window size. Changing zoom or a
window command is not evidence until measured layout satisfies the same scenario.

When a driver or focused method is retained for reuse, give it a documented script entry,
bounded timeouts, explicit unsupported/failure results and cleanup; register its
tests under the existing ownership policy. A private diagnostic passing once is
not a reusable runner or permission to expand the acceptance matrix. Reuse a
verified environment and install again only when candidate or relevant state
changed. Preserve a fixed VSIX for excluded test/document-only changes only after
checking package inputs, all archived contents and installed runtime identity,
and recording the candidate rebinding. Reusing applicable passing items never
changes a failed gate's status. Use the existing report and a short coverage table;
do not build a cache, cross-run scheduler or evidence platform for acceptance.

Keep the latest checkpoint consistent with the actual run state. Compare total
acceptance time and its components before claiming an improvement; a faster core
gate or successful local repair does not establish a faster complete acceptance.

## Native acceptance environment

Browser-protocol resource checks use a normal installed launch. If a separate
UI Automation or accessibility check needs `--force-renderer-accessibility`,
record that launch separately; its renderer load and timings are not equivalent
to a normal launch. Preserve failures in either environment rather than treating
a passing contrast as proof of accessibility performance.

`bun scripts/test-preview-code-accessibility.ts` launches the production Webview
with `--force-renderer-accessibility` and the VS Code screen-reader body class.
It verifies 18,000 complete source rows, a bounded markup budget, actual offscreen
accessibility-tree text, decorative number exclusion, copy, search, wrapping and
runtime reader changes. Readiness requires the completed, visible, interactive
iframe; an early cleared status label is insufficient. Warm switching starts
after the first visible syntax band has settled. Cold/warm safety budgets are
5/3 seconds; the node budget independently rejects the known unbounded path.
`--normal-launch` runs the same reader scenario without the launch switch as a
separate contrast. These checks cover Chromium's accessibility representation;
installed VS Code and real screen-reader speech/navigation still need native
acceptance. They do not establish whether the historical failure was a regression.

`scripts/test-preview-resource-preparation-production.ts` retains cold continuous
wheels in ordinary and windowed documents, and repeats the windowed case with a
250ms cold syntax-worker fetch. The original four-entry-frame and visible-ready
requirements still apply. Fenced-code asset requests begin before Host rendering;
the marker is a conservative download hint, not syntax ownership. Other code forms
retain confirmed-payload preparation. Both use the existing retryable worker/WASM
caches and do not start an engine or tokenize. A separate idle case checks nearby
preparation without input, and document replacement retires late results. Failure
reports retain blank code-row counts; the accessibility check identifies the
specific switch, syntax, search or reader-change checkpoint before reporting state.

Resolve the active content iframe through its browser-protocol frame owner and
check its actual ID, CSS visibility and nonzero size. Older supported VS Code
versions can omit `window.frameElement` inside an otherwise interactive Webview. A missing
content-world accessor does not establish that the editor failed to load.

If VS Code reopens the disposable Markdown file in the text editor, use
**Open With MEO Enhanced** and verify the saved document in the resulting Webview.
During cold startup, reopen the editor picker to check that the MEO editor is
registered before sending the command. A picker opened earlier can still show
only the text editor. Verify the saved content in MEO and edit and save again.

Workbench tabs and unrelated views may retain several iframe rectangles. Native
clipboard/menu probes use the shared `readWebviewPoint` owner-id mapping and hit
test; they must not require one iframe in the whole Workbench or choose the first
one. The pointer driver keeps that same mapping. Receipt diagnostics distinguish
the DOM observation time, Node binding arrival, acknowledgment and underlying
failure; they do not extend the input deadline or authorize a press after a
missing timely move receipt.
Register the receipt in the observed frame's current CDP execution context. A
page-level exposed function can skip a previously loaded child when the attached
Workbench did not report its loading history. Check the receiver before input,
retain its original deadline, and remove that context's binding and listener.

Before using browser-protocol pointer input in an installed Workbench, run
`bun scripts/test-native-input-delivery.ts`. This bounded driver contract verifies
actual press/move/release receipts, rejects an acknowledged but undelivered press,
rejects pending/covered frames and removes its observer on failure. It runs separately
from quick and does not establish Windows OS input coverage.
Delivery receipts use a temporary protocol binding rather than renderer polling:
a delivered event must remain observable while a mode transition delays drawing
or runs a long task. Regressions delay frames or run a post-release task and require
the real trusted release within the original deadline; dropped-event controls still
fail. Each gesture removes its binding and observer, including failure paths.
Installed resource fixtures admit stable target geometry before a gesture; editor
readiness alone does not finish an asynchronous toolbar-width change. If a trusted
move reaches the old location and current geometry proves that the target moved,
the driver admits one fresh position before its first press. An undelivered move,
unchanged wrong target, failed press or release is never retried. Comparison may
legitimately be ready or unavailable; resource checks do not require one outcome.
Before pressing, the driver requires trusted pointer movement at the current
target. A newly admitted Webview may acknowledge a move before its input route
has delivered it. The dropped-move negative control requires zero press commands;
this is an observed delivery boundary, not a fixed quiet delay or action retry.

For a disposable document already opened in an isolated, normally installed VS Code
instance with its debugging port enabled, attach the same check with:

```powershell
bun scripts/test-native-input-delivery.ts --browser-url=http://127.0.0.1:9337 --heading="unique disposable heading" --selector=".target-selector" --dx=24 --output=.local/native-input-delivery.json
```

Omit `--dx` for a click. Scope the owning instance, document heading and target before
invocation; a drag changes the target's layout. The probe selects one active content
frame and visible outer Webview, maps coordinates through their owners, and requires
trusted pointer receipts before advancing. Missing delivery is reported as
`native-input-unavailable`, distinct from a later product assertion. It never retries
the gesture and attempts release even when the press receipt times out. A CDP event
receipt is browser-protocol evidence; it is not evidence of a physical Windows key
or OS pointer, and this attachment check does not prove installed-package integrity.

For installed pointer checks, establish a visible owned Workbench and activate its
page before input. A hidden launch can acknowledge a press while delivering only
move/release to the document. Confirm actual trusted down/up receipts and the
resulting editor state; changing to a visible active instance is a driver contrast,
not proof of physical Windows input.

For every release, assess the changes since the last published version and choose
the environment before starting setup. The agent owns this choice; the user does
not need to request a VM assessment. Preserve final installed-VSIX and applicable
native behavior checks regardless of the chosen environment.

- **Default: scripted isolated host acceptance.** Install the final VSIX using the official
  `code` CLI with dedicated user-data and extensions directories, and use disposable
  documents outside the development checkout. Check startup and reopening after a
  normal VS Code restart, plus affected native behavior such as IME, window focus,
  save and Save As. Use the installed package, not `--extensionDevelopmentPath`.
  Apply the capability preflight and evidence boundaries in
  [release acceptance sequence](#release-acceptance-sequence); establishing an
  isolated profile does not require computer use or a VM by itself.
- **Escalate for environment risk.** Changed package contents/layout, runtime
  dependencies, installation paths, OS/VS Code requirements, or suspected reliance
  on development-machine files/settings/tools warrant a clean environment when
  host evidence cannot rule out the risk. A separate profile isolates VS Code
  state; it does not prove independence from installed OS dependencies. Select a
  VM or appropriate native platform that can actually reproduce the risk.
- **Authorization and preparation.** Before starting or operating a VM, check
  applicable user and repository instructions for authorization. An explicit standing
  authorization applies across tasks within its stated scope; when it covers the
  required VM work, state the unresolved risk, checks, and estimated setup and
  execution times, then proceed without another confirmation. Otherwise obtain
  explicit authorization in the current task before VM work. Release acceptance
  alone does not grant VM authorization. Prefer an approved disposable baseline
  snapshot with VS Code and test fixtures ready, preserving needed results and
  unsaved test data before restoring it.
  Verify relevant OS/VS Code/runtime versions, preserve needed prior evidence,
  install the candidate and match its SHA-256. Update or rebuild the baseline only
  when its state or versions no longer meet the required scope.
- **Scope and completion.** Run installation/startup and the native cases needed
  for that environment risk. Reuse valid host evidence for other checks rather
  than automatically repeating the full gate in the VM. A restored snapshot is
  setup, not passing evidence for the new candidate. Keep timing-sensitive native
  checks separate from competing stress work. Record the environment choice and
  reason, versions/baseline, artifact hash, results, remaining gaps, and setup time
  separately from test time. If necessary environment validation is unavailable
  or unapproved, complete independent work and report acceptance as incomplete;
  elapsed-time targets never waive required coverage.

## Long-running gates

After explicit authorization, the release entry runs type checking,
architecture checks, every sub-suite from the repository's unchanged full
`bun run test` pipeline, a production build, and package-content validation:

```shell
bun run test:release -- --confirm-long-run
```

The production build runs first, so tests that consume generated assets cannot
accidentally use an old checkout's output. Build failure blocks dependent tests.
Independent static and domain suites retain bounded concurrency. High-risk
browser contracts run before the complete serial production browser matrix;
package validation finishes the base gate. Workflow contracts
verify both that every sub-suite from `bun run test` appears exactly once in
the release plan and that every non-UAT targeted contract is transitively
included in the full suite, so scheduling changes cannot silently remove
coverage.

The ordered commands for `test:unit`, `test:browser-high-risk` and `test:browser`
live in `suites` in [the test inventory](../scripts/test-inventory.json). Add one
command per entry, including any arguments. The direct runner stops at the first
failure. The workflow expands the same entries for scheduling and reporting.
CI runs `test:unit`, including initialization, change acknowledgements and
Webview recovery. Run `bun run test:inventory` to check registration and repeats.

Each runnable test also has a resource classification in
`scripts/test-inventory.json`: `process` permits bounded concurrency for isolated
process-only work; `exclusive` runs without any other command in this workflow.
Browser, real frame/pixel/timing, desktop focus, clipboard and native input checks
use `exclusive`. Unknown commands default to exclusive execution. A queued
exclusive test cannot be starved by later process checks. Other terminal sessions
are outside this lease: do not launch competing browser, native or stress jobs.

The workflow expands test aliases into individual script executions, preserving
their arguments, environment and within-group order. Within one release invocation,
identical script/argument/environment combinations share their first execution;
every logical occurrence still has a result and an evidence reference. A failed
first execution remains failed for all its occurrences, without retry. Distinct
arguments or environments execute separately. Independently invoked packs remain
self-contained; the documented alias overlaps do not require redundant execution.
It does not add browser
workers, remove cases, change thresholds or retry tests. During release, a test
failure does not short-circuit the remaining independent scripts or stages:
collect their results in the same run, then report a failing gate. Infrastructure
errors that prevent safe execution stop the run. Short repair and endurance
workflows retain stage failure boundaries. Direct `bun run test` retains its
existing shell behavior; use the guarded workflow for release evidence.

When the acceptance scope includes full-document supplements, use one entry:

```shell
bun run test:release -- path/to/disposable-document.md --confirm-long-run
```

The plan first completes every base release check, including package validation,
then runs the unchanged complete font sweep and all endurance contracts. The final
input/artifact check still covers the whole combined run. Document bytes
join the before/after input fingerprint even when the fixture is ignored or outside
the repository. A failed base census blocks supplements; a failed supplement blocks
its downstream stages. The overlapping endurance preflight references the same
candidate's earlier results. Omitting the document intentionally selects only the
base gate, so it must not be reported as full-document or native acceptance.

Each invocation owns a fresh `.local/test-runs/<run-id>/` directory. `report.json`
records per-script commands, status, elapsed time and separate stdout/stderr logs;
it is checkpointed after each result. Stage times measure actual wall time,
including scheduling, rather than the maximum single-command duration. The
console lists the ten slowest executed commands. Reused results are labelled
separately and point back to the original evidence. Never infer completion from
the latest console line: require the final report's passed status and complete
coverage. Keep the report and all referenced logs together.

Total time starts before inventory and fingerprints. Reports include preparation,
final verification and individual fingerprint section times, physical file/byte
counts and shared dependency nodes. Resource wait is included in command wall time.
Input hashing reads actual bytes and retains file boundaries, directory membership
and link targets; physical nodes are shared only within a single snapshot. The
final snapshot reads them again. Never replace installed-content checks with only
lockfile or modification-time checks. Architecture fixture checks call the same
rules with fresh per-fixture state, retaining CLI and staged-index coverage.

### Conservative release resume

An interrupted or previously successful run can be resumed only after verifying
that OS motion/theme preferences, installed fonts, display and other external
conditions are unchanged, and no abandoned test/browser processes remain.
A hash cannot establish those host conditions; when
they are unknown, start a fresh run. The executing agent performs this check;
the user does not need to manage test IDs or hash inventories.

```shell
bun run test:release -- --confirm-long-run --resume=<previous-report.json> --same-environment
```

Resume additionally requires matching commit/index identity, source/test/config files, installed
dependency contents, Bun/Node/browser executables, process environment, host
identity and the expanded plan. Changed inputs, missing/changed evidence,
an apparently live previous runner, and any recorded failure reject resume.
The original report is never overwritten. Build and package checks execute
again; a different built artifact invalidates reuse and reruns the test cases.
Incomplete scripts restart from their beginning, never from the middle of a
stateful scenario. Inputs and built outputs are checked again before success.
This does not import historical ad-hoc logs. A standalone font sweep is not
resumable; in the combined plan only an entirely completed font script can be
reused, never a partial mode/position sequence. Changing the selected document
invalidates the combined plan's evidence.

The resume implementation does not infer which tests are unaffected by a code or
test change. Its rejection leaves the separate evidence-review path in
[release acceptance sequence](#release-acceptance-sequence) available; that path
must verify every reused result and all remaining coverage without altering the
runner or historical reports. A repair alone does not require a whole-gate rerun.
Do not restore an earlier checkpoint to conceal a later failure. Do not use
resume as an automatic flaky-test retry or as evidence from a different OS.

For future speed improvements, first use the recorded per-script times to split
isolated functional checks across independent machines. Timing, focus and pixel
checks need exclusive resources. A changed-file heuristic is only an early
feedback tool and must not replace complete release coverage. These boundaries
follow the [Playwright CI guidance](https://playwright.dev/docs/ci) and
[sharding guidance](https://playwright.dev/docs/test-sharding); the current
implementation keeps the existing Bun/Puppeteer tests.

The existing `bun run test` command remains the complete test pipeline for CI
compatibility. Agents and local repair work use the guarded release entry when
requesting that pipeline as part of a full gate.

The simplified large-document entry is a shorter stress test, currently about
one minute on a steady local machine and budgeted at about 1–3 minutes:

```shell
bun run test:large-document -- <document> --confirm-long-run
```

It runs the production large-document benchmark, an eight-edit strict
full-document UAT, and the production live-scroll integrity check in that order.
All three commands run serially so their performance measurements do not
contaminate one another. Despite the shorter duration, this remains a stress
test: an agent must wait for explicit user authorization in the current task
before running it. Omitting `--confirm-long-run` is rejected; `--dry-run` may be
used without authorization to inspect the exact plan.

The full-document endurance entry first runs save concurrency, transient-input
flush (including IME), and recent rendered-block, search,
reload, table interaction, change-review, diff-gutter, and code-block line-number
regressions. It then preserves the original high-intensity UAT and finishes with
production live-scroll integrity against the same document:

```shell
bun run test:endurance -- path/to/document.md --confirm-long-run
```

Use the recommendation and authorization policy above before either long run.

## Release candidate evidence

Package bundled output with `bun run vscode:package --out <artifact.vsix>`.
The package script uses `--no-dependencies`, matching the VSIX content gate and
the exclusion of `node_modules/`: runtime dependencies are bundled into `dist/`
and `webview/dist/`. This also avoids npm dependency-tree enumeration against a
Bun-installed development tree. Keep the prepublish build and archive/runtime
checks; the flag does not establish that the bundles are self-contained.

Before a release, compare the last published tag with the candidate commit.
Map every user-visible change to a relevant contract or native acceptance result,
and write release notes from that inventory. Do not describe an unconfirmed report
as fixed. Record the candidate commit, clean working-tree state, runtime versions,
commands, exit codes, log locations, and final VSIX size and SHA-256.

After packaging, run `bun scripts/test-vsix-contents.ts <artifact.vsix>` against
the final archive. This verifies CRCs, release manifest identity, file inventory,
licenses, and every UTF-8 text file (including VSIX metadata) for private build
paths and credentials. `bun run package:check` also checks prospective package
contents and relocated Puppeteer/QuickJS/WASM operation in Node without development
dependencies. Publish the same final file to every release channel; rebuilding
after acceptance requires repeating the artifact checks.

When font-size or viewport behavior changes, supplement the release gate with
`bun scripts/test-font-size-full-document.ts --document=<absolute-markdown-path>
--confirm-long-run` on a representative rich document. The runner checks every
sampled position in Live, Source, split Source/Preview, and Preview through five
size increases and decreases. Record the fixture hash and anomaly count. Near
the document end, either increasing or decreasing font size can exhaust the
available scroll range. Count a frame as bottom-constrained only when preserving
the same source anchor would require scrolling beyond the measured maximum and
the actual scroll is already at that boundary. Report those frames separately;
any remaining displacement over 12 px is a failure. Track table rows by their
captured source identity, excluding duplicated sticky-header rows, since a
previous DOM node can be reused for a different table.

Preview font sampling waits for the visible, non-inert reading surface and normal
visible diagram presentation. It follows an immutable painted character in the
one-third reading band; a block top or whole-table height fraction can name
different content after reflow. Replaced text must rebind to the same unchanged
source block. Graphics without a text caret use a relative reading point in
physical pixels. Real paragraph whitespace uses its two painted source boundaries;
estimated viewport gaps cannot provide this witness. The document start and an
empty estimated tail retain their boundary. Missing witnesses fail. Keep all sampled positions, five increases and
decreases, fourteen painted frames and the same 12 px threshold. A painted
character at the old document end must take priority when font growth creates
available scroll space; the no-text tail still follows its boundary.

After focused fixes and review have converged, establish applicable complete base
coverage before endurance using the release acceptance sequence. Keep browser performance and
native endurance runs serial to avoid resource contention. Diagnose failures with
the smallest reproducer and use the per-script census to inspect the full result,
then complete the affected formal checks on the corrected candidate. For unchanged
interrupted runs, use conservative resume above. Do not retry failures until one passes
or lower endurance limits to obtain release evidence. A short runner preflight
is useful during setup, but must be reported separately from the full run.

Adaptive endurance loads production KaTeX styles and fonts and locates table
cells by their source-mapped row, including quoted tables. Unsupported quoted
formula shells are reported rather than edited through the outer editor. For
rendered blocks taller than the viewport, visible history checks the edited source
line. A document-end scroll clamp is counted separately only when the target line's
removed height accounts for the entire scroll-limit change without oscillation.

The full-document editing UAT loads the packaged Mermaid runtime and verifies
its render entry before creating the editor. Missing renderer dependencies are
fixture failures; an error fallback must not stand in for normal rich-document
rendering. Keep all original input, history and painted-frame assertions.
Mermaid endurance edits use a single browser text insertion, retaining the literal
source container prefix and one history group. Verify input delivery and exact
undo/redo separately from clipboard-specific and OS-input contracts.

The full-document endurance runner exercises editor history and viewport
stability; it does **not** exercise VS Code's auto-save scheduler or real disk
persistence. When save behavior changes, supplement it with native acceptance.
The reusable `scripts/test-vscode-auto-save-endurance.cjs` runner is loaded through
VS Code's `--extensionTestsPath`, alongside `--extensionDevelopmentPath=<repo>`.
Launch it in a dedicated disposable workspace with separate `--user-data-dir`
and `--extensions-dir`, and `--remote-debugging-port=9337`. It requires:

- `MEO_CONFIRM_LONG_RUN=1`, only after explicit authorization.
- `MEO_NATIVE_ENDURANCE_WORKSPACE`: the absolute path of that disposable workspace.
- `MEO_NATIVE_ENDURANCE_ROUNDS`: defaults to 60 (1–120); use three rounds only
  for setup verification, then the default for candidate acceptance.
- `MEO_NATIVE_BROWSER_URL`: defaults to `http://127.0.0.1:9337`.

The native runner creates its own Markdown fixture, uses `afterDelay` at 1000 ms,
and keeps one document session alive across Source input, Live table editing,
undo/redo, and Preview transitions. It waits for actual platform save events and
admits only the unique active Webview containing its fixture heading. Live cell
input activates the rendered cell before requiring its visible native textarea.
These readiness checks retain the existing per-operation deadlines. The runner
compares exact expected text with TextDocument and disk, checks cell focus, then
reopens the file. It never calls `document.save()` to simulate auto-save. Results
are written to `auto-save-endurance-result.json` in the disposable workspace.
Budget approximately 3–6 minutes in addition to full-document endurance. This
complements, rather than replaces, the native focus-change/window-change and IME
acceptance described above. Do not use an actual user workspace or edit a user's
original document for this runner.
After the automatic-save rounds, the runner temporarily disables auto-save for
two independent terminal handoffs: actual Developer Reload Webviews and native
close/reopen with a pending cell. Before each command it requires the new value
only in the native textarea, with the editor, Host and disk still at the previous
revision. A new Webview generation must then expose the recovered text. Reload
requires the original Host and Webview to agree before an explicit save. Close
may instead preserve an exact, visible untitled recovery copy if the original
can no longer be safely written; the reopened original and disk must remain
unchanged, the complete local copy is saved as separate test evidence, and only
that identified disposable buffer is discarded during cleanup. An absent or
incomplete recovery is a failure. Synthetic beforeunload is separate evidence.
Final release acceptance loads this owner from a normal installed VSIX through
the isolated native observer; an extension-development launch alone does not
prove the installed archive boundary.
Editor-tab close does not establish whole-window shutdown recovery. Also use a
fresh installed profile with auto-save off and normal hot exit: input a confirmed
native cell value, prove that CodeMirror, TextDocument and disk still contain the
previous revision, then immediately issue normal Workbench Quit. Observe that
all owned Code processes exit, restart the same profile, and admit the restored
document independently of the expected text. Require the exact original or a
visible complete recovery copy; the observer must not supply recovery content.
Keep this result separate from same-process reload/close and clean-file restart.
This normal-quit check does not establish forced termination or crash recovery.

## Manual F5 acceptance

For Preview host-shortcut changes, run the short native check after building:
`./scripts/test-vscode-preview-shortcuts.ps1 -CodePath <absolute-Code.exe-path>`.
It starts a hidden VS Code extension test instance with its own disposable user
profile, workspace and extensions directory. Real keyboard input must open the
workbench command palette, Quick Open and a two-stroke binding from full and
split Preview, with Live as a binding baseline. The runner writes `result.json`
and a command-palette screenshot under `.local/probes/preview-shortcuts-*`.
This supplements the production browser checks; it never edits user keybindings
or invokes the command under test through `executeCommand`.

Manual acceptance should also be risk-based. Test the changed surface first,
then do a short transition check around it: Live/Source/Preview mode switching,
typing and undo/redo, cursor visibility and scroll stability. Add Mermaid/math,
tables, themes, or export only when the change can affect them. Reserve the
complete top-to-bottom document walkthrough for an explicitly scheduled
release acceptance session.
