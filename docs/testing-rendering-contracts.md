# Rendering and layout checks

Follow the [daily repair loop](testing-workflow.md#daily-repair-loop) and
[document-scale coverage](testing-workflow.md#document-scale-coverage) when selecting cases.
[Long runs require separate authorization](testing-workflow.md#long-run-recommendation-and-authorization).

- [Fonts and preferences](#fonts-and-preview-preferences)
- [Tables and code](#large-tables-and-code-blocks)
- [Images and export](#images-links-and-export)
- [HTML and responsive layout](#html-and-responsive-layout)
- [Diagrams and rendered source](#diagrams-and-rendered-source)
- [Scrolling](#native-scrolling) and [viewport work](#viewport-work-and-virtualization)
- [Preview updates](#preview-pending-code-updates) and [startup](#editor-startup-and-loading)

## Fonts and Preview preferences

`scripts/test-editor-font-wheel.ts` covers the default-enabled independent wheel
setting, Auto-to-Custom adjustment from the displayed size, persistence/reopening,
coalesced saves, ordinary scrolling, Live/Source/Preview input, fine trackpad
deltas, Ctrl/Cmd modifiers, font bounds, and bilingual light/dark settings at
normal and narrow widths. It runs in regression, targeted appearance and browser gates;
visual evidence is saved under `.local/font-wheel-acceptance/`. The existing
font-size viewport contract covers reading-anchor continuity during layout changes.
It also drives a late measured scroll rewrite on the fourteenth rendering
opportunity, after the twelve-stable-frame task can finish. Text and table anchors
retain the existing 12px bound through the same post-measure owner; a newer native
wheel or navigation still takes precedence. Keep the original observation budgets.

Full-document endurance checks formula source/result pairing immediately when the
public undo/redo promise completes, as well as after the existing twelve-frame
history observation. Native text focus alone does not establish completed formula
presentation while its accepted input generation is still pending. The existing
history restore owner retains its original retry budget and cancellation rules.
The production history browser contract holds the real idle presentation callback
beyond that focus retry budget: the public operation must remain pending, then
return focused paired source/results after release. Waiting for the presentation
owner does not consume focus attempts; new input and disposal still cancel it.

Retained Preview settings are covered by `test-preview-webview-adapter.ts`
(cache invalidation, delayed preload/render retirement, coalescing and unchanged
switch reuse) and the font-wheel browser contract (Custom to Auto while hidden).
The font-wheel contract also requires ordinary trusted wheels to be non-cancelable
after releasing the modifier or completing a pinch, while Ctrl/Cmd wheels still
cancel their default. Modifier-only fine wheels without a keydown retain their
first delta and must not scale the browser surface. Its event trace samples the
completed dispatch in a later task; a microtask between listeners is too early.
The same Preview lifecycle contract must clear a failed render attempt so a later
user action can retry; a superseded attempt cannot consume the next request or
leave the host callback in its diagnostic failure state. Keep this assertion
separate from slow-resource timing so a real slow load is not converted into a
fixed global timeout.
`test-preview-preset-position.ts`, including its existing `--large` invocation,
also changes font size and line spacing while hidden before restoring standalone
and split Preview from Source/Live. It checks the first interactive typography,
no hidden render requests, unchanged contents, the production windowed request
and bounded reading DOM. These extend the existing owning suites; they do not
require a full-document font sweep for an ordinary repair.
Visual evidence is saved under `.local/preview-hidden-settings/`.
`test-preview-rendering.ts` also locks default Preview/export line spacing to
the selected value in both appearances, including values below 1.7.

Preview preset memory is covered by `scripts/test-preview-preset-preferences.ts`
and `scripts/test-preview-preset-preferences-browser.ts` in regression, appearance and
release gates. They verify built-in/custom initial Auto behavior, independent
theme/font/Boolean choices, switching away and back, reopening a fresh document
without Webview state, stale-cache precedence, legacy migration, concurrent Host
writes and persistence failure. Fixed/unsupported controls retain preset policy;
Default retains its existing configuration owner.

`scripts/test-preview-fonts.ts` covers font catalog decoding, family deduplication,
correlated queries, shared caching, failed refresh retention, code font persistence
and the fixed GitHub font policy. The preset preference browser contract also covers
large searchable catalogs, aliases, restored localized font labels before opening either picker,
shared label queries without preference writes, lazy default/fixed typography, and a pinned default during filtering and scrolling,
IME confirmation, separate body/code families, inline/block typography and split Preview.
Short viewports also verify restored selections remain visible after popup sizing, with
toolbar geometry and outer scroll positions unchanged through comparison, filtering and closing.
Unopened font popups must have no comparison rows during startup or catalog arrival;
the open popup retains all existing selection, search and keyboard contracts.
The toolbar menu contract verifies click ownership and nested Escape ordering in
Chinese/English, light/dark and narrow layouts. System enumeration is local-only;
Windows is smoke checked against the installed font collection. Mac/Linux adapters
need native platform verification before release; unavailable queries use fallback fonts.

`scripts/test-preview-font-refresh-browser.ts` covers a font appearing after the
renderer starts, picker refresh and selection, real glyph usage (rather than only
computed CSS), independent body/code fonts, the non-first face of a TTC, and
refreshing an unchanged selection in full and split Preview. Ordinary and
production-windowed documents retain their reading DOM and painted text position
through delayed font loading.
Its controlled catalog simulates a stale native font collection without installing
fonts on the machine. On Windows, the font catalog contract also checks real
font-file discovery and missing-family rejection; a real install in native
VS Code remains a release smoke.

## Large tables and code blocks

The user-facing inventory is in [testing-feature-coverage.md](testing-feature-coverage.md).
`scripts/test-mode-wrapped-line-position.ts`, included in `test:input-presentation`,
checks immediate trusted clicks and the first digit on a cold Live surface five
times, plus actual reading text inside a giant wrapped paragraph through Source,
Live and Preview. `scripts/test-editor-mode-preparation-production.ts` also gates
cold Live preparation and checks that a newer mode intent reveals its own surface.
Performance strategy comparisons are opt-in through
`scripts/benchmark-document-strategies.ts --confirm-long-run`; see
[the policy evidence](large-document-policy-evidence.md) for fixture dimensions,
cold/warm definitions, input/heap measurements and native-test limitations.
`--cpu-profile` saves a separate Chromium profile for each case; those instrumented
runs diagnose call stacks and must not be compared as ordinary timing samples.
`scripts/test-rendered-block-discovery.ts` additionally checks 400 actual tables
mixed with 1,200 literal code examples. It verifies exact table start lines and
bounds tree-root seeks independently of noisy wall-clock measurements.

`scripts/test-large-table-row-window.ts` drives the production Live editor with
1,600 variable-height table rows. It bounds actual mounted cells, checks every
painted native input frame and delayed commit, complete offscreen rich/Markdown
copy, undo/redo row positions, source-cell navigation and mode round trips.
It also covers logical gutter lines, column dragging, narrow/wide viewports,
fractional fonts, source prefix edits, the measured-height path above 12,000px,
and enabling/disabling screen-reader rendering in an open document. Automatic
eligibility is checked at 200x2, 256x4 and 512x2. Run it directly after table,
block-height, native-focus or viewport changes.
`scripts/test-table-worker-history.ts` uses the full production bootstrap and
actual Markdown Worker after a Preview round trip. Every sampled Ctrl+Z/Ctrl+Y
frame must retain the original native cell, source caret positions must be exact,
and the first digit immediately after Undo must reach that cell. This specifically
catches a whole-document readiness wait that the standalone editor harness cannot.
The row-window test also checks stable thumb progress while row heights are
discovered, exact end/reading-row retention on release/cancel/blur, unchanged
automatic and manually resized columns, and native text-copy ownership with zero
unrelated preview allocations. Actual Win32 scrollbar tests remain the native
geometry/interaction check; synthetic pointer intent is not reported as OS input.
The previously focused cell must be able to blur without ending the scrollbar
gesture. This catches capturing window blur listeners that incorrectly observe
descendant focus changes; actual window blur still completes the gesture.
The input focus production regression also replays a Webview blur/refocus between
the same table pointer press and release, as observed during native activation.
Same-cell and cross-cell text clicks accept their exact caret. Grid, resize and
blank toolbar clicks retain the prior document/native caret and backward range.
They also cover delayed focus after release, Tab, the first character and Undo;
active-window frames must not lose an outline after it first appears or replace
unchanged cell DOM.
Native scrollbar checks first calibrate both directions in an ordinary scrolling
container. Grips must exclude native arrow buttons; the lower vertical grip uses
`clientTop + clientHeight`, excluding any horizontal scrollbar. A track click or
arrow press must not be reported as a thumb drag or as a table-window failure.
`scripts/test-large-table-gutter-budget.ts` independently exercises the complete
1,600-row accessibility DOM, so row virtualization cannot conceal unbounded
gutter work. `benchmark-document-strategies.ts` provides benchmark-only
`table-eager`/`table-windowed` controls without adding a user-facing performance
switch. Initial GC heap measurements are outside `startup.initMs`; the later
confirmed-interactive navigation timestamp includes GC and is not pure startup.

`scripts/test-preview-table-bands.ts` checks source-backed 32-row reading bands
for giant top-level Markdown tables. It compares every rich row and complete
export with the original renderer, bounds inline parsing as well as HTML,
and verifies complete search/source navigation/copy. Logical table copy joins
internal bands back into one table. HTML containers, nested tables, GitHub and
custom renderers retain the complete semantics. Column preferences retain a
source-table identity across edits and prefix line changes; schema changes reset it.
`scripts/test-preview-table-bands-production.ts` uses the actual production
bootstrap and Worker. Run it both normally and with `--sync`: it checks bounded
DOM, real wheel and Find navigation, top/end intent, native keyboard navigation,
column consistency after visiting new bands, resize/DPR, screen-reader fallback
and every delivered unchanged compositor paint during Source input. Wait for the
split handoff's inert/visibility state before treating its reading surface as
accepted. Internal table bands do not imply a fresh Preview document for every
512-row file: the standalone table admission is separately measured at 1024 rows.
`scripts/test-preview-table-source-identity.ts` inserts preceding Source paragraphs
while split Preview independently reads an unchanged ordinary table containing
HTML, math and footnotes. Both full-DOM and windowed paths must retain original
row/formula DOM, column widths and every observed compositor paint.
Before sampling, a trusted wheel establishes the independent reading position
and the fixture verifies the edited paragraph is fully above that viewport;
startup can supersede an earlier programmatic scroll. Source marker
coordinates must belong to the accepted Preview revision, and mapped source-line
changes must retain the exact fractional glyph witness.

`scripts/test-preview-giant-code-highlight.ts` bounds actual token DOM writes for
an 18,000-line fence across scrolling, wrapping and theme changes. It verifies
full selectable text, multi-line grammar and bracket depth from preceding,
offscreen rows. `scripts/test-preview-palette-stability.ts` rejects unchanged
palette refreshes that remove/reapply reading-root styles, and checks real color
changes still propagate. Both belong to the browser release gate. The fence reuse
contract also retains full export highlighting and fallback-only languages.

`scripts/test-markdown-structure.ts` also caps real ParseContext offscreen
registrations for a 2,000-host corpus through twelve first/middle/last viewport
demands. `scripts/test-large-table-gutter-budget.ts` measures real row-geometry
reads in a 1,600-row editor, checks complete visible line-number alignment and
DOM retention, and preserves distant overview endpoints, search, resize and
line-number remounts. It is a targeted browser check; the normal table, search
and diff ruler tests retain their existing gates.

## Readiness and visible content

Webview viewport setup waits for an editable mode to be applied before sending
fixture navigation or sampling its controls. The mode button projects a request;
Source preparation can still be pending. Check the visible, interactive editor's
mode and the completed saved-mode projection, then keep the existing frame samples
and behavioral assertions. Do not wait directly for the expected diff-row or gutter
counts. Intentional transition-frame and pending Preview checks retain their own
observation windows.

The startup shell can disappear to expose loading feedback while the mounted
editor remains inert. Before ordinary fixture input, require the visible,
non-inert editor surface for the applied mode; shell removal or mounted text
alone is insufficient. Keep cold/pending-work scenarios and their original
input, undo, resource-budget and reading-position assertions.

Document-update fixtures use strictly increasing Host revision numbers for changed
content and verify the complete text was applied before starting another scenario.
A captured `docChanged` message or a fixed frame delay does not establish that
precondition; reusing a revision for different text can leave the old document on
screen. Keep the later theme, trusted-wheel and painted geometry assertions.

Responsive table setup waits on the visible Preview iframe's own animation-frame
clock after outer Webview frames. Its ResizeObserver projects wrapper widths on
that document; outer frames can still expose the preceding width. Keep the full
theme/mode/continuous-resize matrix and the original geometry limits. A finite
pause of the iframe clock must expose the old setup race and the owner-clock
barrier must complete after release, without polling for the expected widths.

The Preview reading-surface contract waits for the production opening cover and
loading/inert state to finish before font or layout scenarios. Mounted text alone
does not prove that native input or a selection can reach the reading document.
It also checks blank space inside an unchanged code block as a physical reading
witness, including fractional upstream movement. A resized or detached block must
reject that witness and leave reflow to the existing semantic/text anchor paths;
the full DPR/zoom matrix retains exact scroll, selection, focus and copy assertions.

`test-live-widget-positions.ts` also replays CodeMirror's fallback attempt to
reuse one table's DOM for another source range with the same shape. The original
table must retain its content and source identity; proven position mapping still
retains native DOM across preceding input. The full-document font sweep preserves
collected anomalies and the active step if a later measurement is interrupted.
It records the initial witness and all fourteen rendering opportunities per size
change; the dirty synchronous post-click DOM is outside that painted window.

Clipped rendered-content history verifies the exact changed native source target,
collapsed selection, real editor focus and full caret visibility after undo.
Retain the clipped-preview precondition and exact history snapshots. A derived
Mermaid graph below that source need not also fit in the viewport: revealing it
again would violate the single history-positioning intent.

## Images, links and export

Pasted-image naming is covered by `test:image-storage` and the production settings
and link-destination contracts. They verify the document-name default, all naming
presets, continuing numbers across image formats, concurrent exclusive creation,
Chinese folders/document names, escaped Markdown targets and final-file-name alt
text. Settings coverage includes persisted selection, bilingual search and narrow
light/dark layouts; `MEO_SETTINGS_SCREENSHOTS` captures the naming controls.
The storage contract also checks exact-content reuse within the configured directory,
all naming presets, cold concurrent pastes, shared-directory documents, JPEG/TIFF
extension aliases, bounded multi-chunk comparison, same-size differing contents,
and external rename/edit/delete without stale matches. Only regular files of the
same image type are candidates. Directory/symlink guards and exclusive creation
remain in force. The production link-destination contract bridges real clipboard
image requests to the Host file saver in ordinary and actually budgeted Source/Live
documents, checking one file for two pastes, escaped reused paths, text, selection,
focus, undo/redo and saved bytes.
The clipboard-image root contract also runs the production directory resolver with
isolated POSIX and Windows path adapters on every OS. Relative-only settings reject
either platform's roots and drive-relative paths; advanced rules retain explicit
absolute destinations. Native filesystem creation and symbolic-link checks still
run with the real host path adapter.

`scripts/test-link-candidates-production.ts` initializes the standalone fixture's
host font variables and measures native textarea text through Chromium's debugging
protocol. Its real mouse-click checks cover both single-line and wrapped paths in
monospace and serif fonts, retaining caret, completion-resume and insertion assertions.
Native character bounds establish the target's visual line; a shared table-row
height or a separate div mirror cannot establish the native text layout.

`scripts/test-pdf-page-background.ts` runs in the browser gate and uses the production
PDF renderer for every built-in preset and a custom dual-theme preset. It compares
the final PDF's full-paper background drawing on every page against the rendered
document color, including non-white light backgrounds, dark backgrounds, custom
zero/variable margins and a partly filled last page. DOM color checks or a PDF file
header alone cannot catch a contrasting frame in the printed page margins.
`scripts/test-html-content.ts` covers shared HTML tag/style filtering in default
HTML/PDF/DOCX output, adjacent and nested fragments, CommonMark boundaries, image
dimensions, and Live source-above-result editing. Plain clicks on inline and
block HTML links enter the same source editing paths as surrounding HTML text.
Native drags keep the rendered selection through release and copy. The browser
checks also cover disclosure/link actions, undo and mode continuity,
tag/attribute completion, closing tags, literal paste and IME input. They
use the shared input candidate menu. `scripts/test-html-completion-production.ts`
covers its Live/Source tag, attribute and value insertion, single-step undo/redo,
unfinished block tags across Markdown parse transitions (`<p` → `<pr`), quiet
unfinished markup and retained warnings for completed unsupported tags,
paired quotes to the right of an unfinished tag's attribute value,
manual activation, disabled and reconfigured settings, Escape caret retention,
IME ownership, shared placement and bilingual light/dark/narrow screenshots under
`.local/html-completion-acceptance/`; it belongs to regression and browser/release gates.
`bun scripts/test-html-content.ts --styles-only` isolates the shared style-policy
and production rendering checks. Its imported style-policy suite covers valid and
invalid values, duplicate/shorthand order, logical sides and incomplete declarations.
The same owner checks linked CSS with Chinese/spaced paths, nested and cyclic
imports, conditional layers, embedded images/fonts for HTML/PDF/DOCX, actual
browser font loading, static custom tags, important declarations, modern colors,
transforms, overflow and vertical writing. Live and Source-side Preview replace
a held stylesheet request and reject its late result after a newer link wins.
The separate native command `bun scripts/test-vscode-html-compatibility.ts --code
<Code executable>` compares 26 witnesses with the real installed built-in Preview
and records explicit font isolation, embedded-resource and literal-code differences.
Build first for its production smoke. In Live, a plain click on a rendered HTML
fragment link opens its source and leaves VS Code's native fragment handler idle.
Dragging retains the rendered text selection, and Ctrl/Cmd-click reveals the
target in the editor. The test then opens MEO Preview,
verifies Host-loaded CSS/imports/fonts/backgrounds and saves the linked CSS through
the VS Code API to verify automatic refresh. Cold Webview admission has its own
120-second budget; subsequent resource checks retain their 30-second conditions.
The same focused contract includes the common HTML compatibility fixture:
document/inline semantics, scoped styles, grid/flex and custom properties,
static SVG/MathML, native controls/media, loaded pictures and CommonMark containers.
Both normal and windowed Preview retain the document stylesheet independently
of the source block's mounted state; Live uses the existing complete-context
worker on optimized documents. Preserve GitHub's captured compatibility corpus.
Its production Webview checks cover Live, standalone Preview and Source side Preview,
light/dark ordinary documents and documents above 1 MiB, computed formatting,
empty border/background visibility, nested padded table containers, actual
loaded image fitting/position/radii and width-only aspect ratios, source
preservation and unchanged HTML node identity after prose input. GitHub's separate
filter remains unchanged. Screenshots are saved under `.local/html-style-audit/`.
Inline author boxes also check nested sizing, stylesheet and explicit box-model
overrides, and that the actual text stays within its declared content box.
`scripts/test-toolbar-menus-browser.ts` checks narrow Live/Source/Preview switches
at fractional display scale, preserving toolbar bounds and source while requiring
zero window error events, including ResizeObserver delivery errors.

## HTML and responsive layout

`bun scripts/test-html-content.ts --lifecycle-only` checks pending/loaded native
picture and srcset nodes, uninterrupted audio, form/disclosure state, changed URLs,
removal and single/equal-text reloads in ordinary and actual Worker-backed documents.
It checks native input, unchanged node identity, per-frame geometry and compositor
pixels. `scripts/test-document-reload-mermaid-viewport.ts` also drives the real
toolbar/Host reload roundtrip after disjoint HTML edits and unfinished markup;
one confirmed reload must retire stale source bounds and duplicate previews.
`scripts/test-mermaid-split-refresh.ts` pairs both editing layouts with ordinary
and Worker-backed documents, keeps accepted diagrams through pending syntax,
checks actual compositor frames and verifies selection/removal cleanup before its
existing slow-render, cache, error, theme and stale-result scenarios.
Its accepted-source probe verifies that optimized documents do not incur a
second typing debounce, ordinary batches survive no-op refreshes, and delayed
presentation uses the latest mapped source lines. Native input bursts retain
bounded render counts on both size paths; latency comparisons use a fixed graph,
viewport and warm-up with separate scheduling/render/commit measurements.
The same owner checks input quiet deadlines with a controlled clock: elapsed
paint frames count toward the existing 120ms optimized-input window and the
ordinary Mermaid batch window, rather than starting a second full pause. Use
`bun scripts/test-mermaid-split-refresh.ts --quiet-deadlines-only` for that slice.
`scripts/test-preview-webview-adapter.ts` bounds the default visible refresh wait
to 80ms while retaining latest-input batching and one in-flight render.
The Mermaid owner also checks stable layout icons/captions and image-button paint
during ordinary/Worker-backed input, wrapped source, both layouts and sticky headers. Transient
image-copy guards reject activation immediately; persistent errors dim normally.
Pending source discovery must not copy empty text. Use `--controls-only` for this slice.

`bun scripts/test-preview-table-layout-production.ts --live-update-only` isolates
Live HTML table input stability. Caption/cell typing and undo/redo check every
sampled layout and actual compositor PNG column widths, including rowspan/colspan.
  Undo/redo also checks fitted columns at the next microtask, before a later
  resize delivery can conceal an unfitted accepted HTML result.
Ordinary and optimized fixtures verify the real Worker and derived-work budget,
unrelated node reuse, source preservation, mode remount, hidden-table reveal and
pending-update disposal. The full table-layout owner includes these checks;
screenshots are saved under `.local/html-table-update-audit/`.
The HTML content checks
verify pasted HTML opens source without reformatting or moving the native caret,
including trailing blank lines, hidden fragments, sibling blocks and history.
For ordinary and optimized trailing-line pastes, formatting Undo and paste Redo
must restore both the accepted state and native DOM caret before the next input.
`test-code-mirror-history-selection-adapter.ts` keeps formatter before/after
selections in the same native history event, including later caret moves,
nonhistorical rebasing and explicit selection precedence. The block-formatting
owner also verifies a formula caret beyond the minimum text difference; a change
boundary must not replace a valid formatter history selection.
Source/Live transitions continue to respect the caret; inline HTML and code keep
their own input paths. `bun scripts/test-html-content.ts --pointer-only` runs only
the HTML layout/gutter alignment with hidden trailing nodes and nested containers,
HTML/math final-row clicks, native source dragging and actual Ctrl+C/Ctrl+V round trips,
the nonselectable format action and source presentation through pointer release, including
entering a native table cell whose widget bypasses CodeMirror's pointer handlers. The checks also
cover forward/reverse HTML/math cross-block drags, keyboard selection extension,
source-only copying, exact cut/undo/redo and native HTML reading selection.
`bun scripts/test-html-content.ts --selection-only` isolates those selection checks.
The same slice runs `scripts/rendered-widget-pointer.ts` against actual ordinary
and optimized policies. Block/inline HTML keeps its growing native range through
small pointer moves and harmless editor transactions, including entry from a
focused control. Native copy/paste and one-step undo verify the rendered text;
native input and noncancelable browser composition cannot mutate the reading
DOM, and a subsequent drag remains available. Stationary clicks enter source only
after release, while returning drags and cancellation preserve reading. Formula
results and property pills retain their widget through press/drag/cancellation
and enter source after a completed click.
Editing previews must not add a second copy of rendered text to the native source
selection. Native VS Code clipboard acceptance has a separate disposable-profile
launcher: `./scripts/test-vscode-html-copy.ps1 -CodePath <Code.exe>`. Build the
current extension and Webview first; it checks mouse selection, Ctrl+C, the workbench copy command,
Ctrl+V and whole-document copying through the system clipboard, restores previous
clipboard text, and records results under `.local/probes/html-copy-*/`. The isolated
launcher uses CDP rather than the host mouse/keyboard and writes only temporary
fixture documents. This does not verify the user's existing profile or keybindings.
The HTML browser checks also
verify that empty/hidden fragments remain discoverable as muted source without
adding an empty preview. Screenshots under `.local/html-fragment-acceptance/`
cover Chinese/English, light/dark and narrow layouts. Existing gutter, mode,
focus and layout contracts use main-document selection to enter HTML source.
The same contract verifies explicit HTML formatting and its single undo/redo,
Live/Source keyboard entry with reassigned and cleared bindings, unified tooltip
shortcut labels, localized filtered-content details, preserved
whitespace, invalid input and late-result protection. Its trusted-wheel scenario
places rendered HTML above the viewport and checks every frame of HTML and math
expansion, preventing unrelated reading-anchor restoration from shifting earlier content.
Word HTML acceptance uses `scripts/test-docx-export-runtime.ts` for inline text,
figure captions, explicit line breaks and exact whitespace in `pre`, `pre-wrap`
and `break-spaces`, including leading/trailing spaces, blank lines, inline runs,
inheritance and overrides. Negative controls keep `normal`, `nowrap` and
`pre-line` space collapsing, while Markdown source stays unchanged. Use
`scripts/test-docx-export-browser.ts` for hidden attributes, CSS visibility,
transparent/zero-size text, closed details, visible child overrides and whitespace
after browser materialization. Inspect
the final Word document in Word as well: its HTML converter retains editable
text but approximates browser typography, ruby and custom list
numbering. Deliberately unclosed tags can still affect following HTML content.
The preset browser owner also checks the painted bounds of long unbroken,
Chinese and wrapped Mermaid labels in both GitHub appearances. The DOCX browser
owner verifies actual diagram pixels in the generated file: complete SVG text
alone cannot detect a label clipped by its foreignObject before rasterization.
Default/export and GitHub Mermaid initialization are separate consumers and both
must preserve the dimensions measured by Mermaid.
`scripts/test-block-editing-transitions.ts` adds a shared production-editor contract
for formulas, HTML, short/folded code and both Mermaid layouts: four directional
boundaries, pointer release, Escape/Enter, reverse Tab, document selection, visible
reading focus and document-end completion without text mutation. It distinguishes temporary hidden-target reveals from explicit long-code
expansion and samples every frame of a tall Mermaid roundtrip, rather than checking
only coordinates after a fixed settlement delay. It belongs to `test:rendered-source`.

## Diagrams and rendered source

`scripts/test-block-passive-updates.ts` covers compact long-code summary focus,
unchanged reading focus through passive refresh and position mapping, retained
neighboring render roots and source tokens during typing, and painted Mermaid
layout icon/caption alignment in both themes, languages, fonts and directions.
It also belongs to `test:rendered-source` and saves visual evidence under
`.local/block-passive-acceptance/`.

`scripts/test-mermaid-viewport-persistence.ts` and `scripts/test-image-layout.ts`
also verify proportional button/wheel zoom beyond the former 4x limit, inverse
steps, retained minimum, viewport-center button anchors after panning, pointer
wheel anchors, unrestricted offscreen movement and reset recovery. Fullscreen
return and content updates retain the appropriate camera without moving the document.
`scripts/test-mermaid-visible-controls.ts` checks visible-canvas anchors with
partial clipping and sticky headers, both editing layouts, host transforms and
CSS zoom. Ordinary and optimized fixtures assert the production size policy and
actual derived-work budget, unchanged source/selection/scroll and SVG reuse.
The image contract also repeats the anchor check after growth into the optimized
path. These contracts save visual evidence under `.local/visual-zoom-acceptance/`.

The Mermaid/formula inner-source matrix and findings are in
[testing-rendered-block-source.md](testing-rendered-block-source.md). Run
`bun run test:rendered-source` for its dedicated input, boundary and appearance
checks; it also belongs to the targeted rendered and browser gates.

`scripts/test-mermaid-partial-line-input-viewport.ts` also samples each native
source input frame in stacked and side-by-side Mermaid layouts, across plain,
quote, list, nested quote/list, footnote and tab prefixes in both appearances.
Enter, continuous typing and undo/redo must retain the code font, source inset,
split wrap width, focus and scroll position, without adding inner line numbers
or modifying real container prefixes. Visual samples are saved under
`.local/mermaid-input-acceptance/`.
Review its operation outcomes against the README, commands, settings and changes
since the last release before selecting acceptance evidence. Gate membership is
necessary, but a visible control or emitted message alone is not a successful
operation. Report browser, Host-contract and final installed-VSIX evidence separately.

`scripts/test-mermaid-editing.ts` checks that a zoomed tall diagram in side-by-side
editing fills the document viewport to its bottom, including after window resizing,
and stops at its block boundary. It covers English/dark and Chinese/light with fixed
editor chrome above the document. Use `--preview-viewport-only` for the focused
regression; the default invocation retains it in the rendered and release suites.

For installed Mermaid checks, confirm the source editing state before choosing a
layout. A wide editor alone does not imply side-by-side mode: SVG readiness and
source geometry also affect the initial layout. In a tall stacked block, the
preview heading may be virtualized below the viewport; an absent heading does
not prove that editing failed. Navigate to the relevant source position to mount
its controls, explicitly select side-by-side when that is the case under test,
then re-establish the intended reading position before checking geometry.
When responsive layout can remount controls, obtain readiness and the observed
width/layout/disabled state in the same DOM observation. Do not accept one node's
state and read a replacement in a later operation. Retain the original viewport,
block-boundary, resize, zoom and unchanged-source assertions.

`test:mermaid-compatibility` uses the shipped offline runtime to check Live and
Preview, real Source split typing, stale-render rejection, focus, reading-anchor
retention, linked editing and light/dark switches. Its export checks cover seven
diagram types, actual ELK/Dagre geometry, author overrides and shared colors;
the browser export check also generates final Word and PDF files. Eight-category
pie charts are checked in both themes, Word drawing bounds against actual page
margins, and PDF heading/description/diagram pagination. Build first.
This focused pack typically takes less than a minute.

`bun scripts/test-mermaid-module-runtime.ts` checks the shared lazy asset graph
under the production CSP, non-executing Source prefetch without duplicate
downloads, concurrent consumers, unchanged official geometry, worker-load
failure/retry, and relocated offline HTML opened through ordinary `file:` URLs.
The HTML case writes and opens a single file, blocks all external and local asset
requests, and checks that valid diagrams render while invalid ones retain source.
Its cancellation cases keep an un-cancelled or still-interested consumer alive
when another waiter aborts, abandon a load only after the last cancellable
consumer leaves, and reject a late abandoned import from overwriting a newer
runtime. `test-mermaid-diagram-render-pool.ts` covers the corresponding queue
retry, stale-result and disposal boundaries. These are resource-lifecycle
contracts; they do not assert a fixed timeout for a genuinely slow first load.
`test-preview-mermaid-runtime.ts` also checks classic loading with nonce-only
script authorization. Build first; the same graph serves editors and exports.

`bun scripts/test-fenced-code-boundaries.ts` checks Source/Live coloring and real
Mermaid source typing at unfinished fences, including quote/list exits, nested
quotes, ordered lists, deleting a closer, authoring an unfinished diagram, and exact document undo/redo. It also
captures light/dark screenshots. `test:rendered-source` includes this contract.
The regression Shiki recovery contract checks longer same-type closing fences and
rejects short or mismatched closers, including unfinished embedded syntax.

`scripts/test-rendered-block-source-appearance.ts` checks source/result dividers
independently from quotation rules in formulas and HTML. It pairs ordinary and
optimized documents with production policy and derived-work budget assertions,
sampling panel boundaries across nested quotes, lists, alerts and footnotes in
narrow dark Chinese and wide light English layouts. Its existing Mermaid/code
appearance cases also cover quoted containers. `test:rendered-source` owns this
contract; `scripts/test-display-math-editing.ts` retains the divider boundary
assertion alongside real source editing and history checks.

## Native scrolling

`scripts/test-tab-switch-reading-position.ts` checks retained Webviews with both
offscreen parking and `visibility:hidden` inside the viewport. Geometric intersection
alone treats the latter as visible; accepting its smaller size can let the outline
collapse Preview and reset its scroll. Check outline on/off, native selection messages,
full/split Preview, built-in presets and actual small-panel resizing. Confirm the
visible paragraph and its offset throughout the return, rather than only the final scroll.
Include VS Code's `clip-path:content-box` ancestor: painted visibility can report
false negatives there, so the correlated Host reply must still permit visible resizing.

`scripts/test-native-scroll-progress-production.ts` checks trusted wheel input in
both directions, instantaneous scrolling and the browser's multi-frame native
scroll animation, with independent visible-content witnesses. The headless wheel
default does not animate, so this test switches only its platform scroll behavior
to native `smooth` scrolling while retaining the trusted wheel event. It belongs
to the regression, targeted viewport and release gates. Late-layout compensation remains
covered by the viewport and virtual-block contracts. Full-document scroll traversal
must reach both boundaries; a capped or stalled loop cannot report full traversal.
Native-animation fixtures declare `MEO_TEST_NATIVE_SMOOTH_SCROLLING=1` before
launching their isolated browser and emulate `prefers-reduced-motion: no-preference`.
The owned browser explicitly enables native smooth scrolling: an OS reduced-motion
preference can otherwise collapse the platform animation even after CSS media
emulation. Keep all intermediate-frame, witness and settling assertions. This
process-local requirement changes no system settings or other fixtures; dedicated
reduced-motion UI cases retain their own media policy.
`scripts/test-preview-native-scroll-production.ts` applies the same test-only
native-animation seam to ordinary/windowed Preview, long code and lists, with
Live/Source controls. It records actual wheel receipt, intermediate reading
witnesses, reversal, fine pixel packets, idle stability, bounded container DOM
and split ownership on/off after deliberately slow loading. Forward/reverse
3600px gestures must complete across cold windows, retaining each mounted text
witness and bounded DOM. Window measurement compensation uses the existing prefix
gap rather than writing `scrollTop`, which would abandon native animation. The
split cases also retain Source's position marker ahead of the reading flow and
cover 125% DPI. The list repeats the crossing before smaller gestures warm its
height map; all cases preserve document content and the editor selection.
The nearby-resource case accepts layout corrections only after reaching the full
native destination, including reversal. After arrival, a real document-height
change may reflow another paragraph without moving the accepted anchor; native
motion retains its original witness bounds.
Physical mouse-wheel and trackpad inertia/feel still require device testing;
CDP packets and native `smooth` calls do not establish that evidence.
The tall-Mermaid viewport contract checks each trusted pixel-wheel event's target,
delta and scroll response, then waits for stable anchor/gap/scroll geometry before
applying its unchanged displacement limit. Failure reports retain event and frame
traces so dispatch timing cannot be mistaken for settled native scrolling.
`scripts/test-rendered-block-scroll-layout.ts` bounds Chromium layout counts when
a 60-row table mounts and scrolls, loads the real Mermaid runtime, and checks
reading retention when either block fills the viewport without a text line.
It rejects redundant source-metadata mutations and geometry reads from detached
or disposing tables, while retaining focused-cell caret measurement.
Its controlled height-map receipt isolates delayed CodeMirror anchoring from
actual DOM movement. It also verifies that background Mermaid warming waits for
native scrolling to settle, resumes afterward, and respects cancellation. Cold
newly visible Live diagrams now also wait for the existing viewport's gesture
settlement; explicit source/theme refreshes and fullscreen remain foreground.
The same test completes real code tokens while holding the reading owner:
ordinary documents refresh immediately, large documents accept after release,
and explicit theme changes remain immediate. An observer on the real highlighter
counts syntax visits so rich prose cannot turn code-block discovery into an
inline-token walk. Trusted wheels also cross CodeMirror's offscreen buffer while
the existing frame owner is held: accepted visible content must not cause a
foreground window commit, while a jump outside it must still present immediately.
`test-live-decoration-history.ts` retains full incremental/authoritative window
comparisons and compares reference-refresh positions within one accepted window,
without interleaving a legitimate queued buffer expansion between snapshots.
`test-preview-mermaid-runtime.ts` requires no runtime call during continuing
trusted wheels, eventual SVG after stopping, and bounded Preview result commits.
Full-document scroll and font sweeps use delayed
SVG adapters to control layout timing; actual Mermaid rendering is covered by
the editing contracts and full-document UAT.
The viewport-controller unit matrix interleaves background document presentation,
native wheel adoption and virtual-gap contraction in both directions. Document
presentation yields its fixed-target projection to the active native reading owner;
explicit viewport controls retain their separate capture behavior.
Standalone bulk edits retain the explicit capture path and end the preceding
native reading owner, including edits between wheel receipt and scroll adoption.
Native layout retention uses the last observed scroll position and line geometry;
nominal height-map movement is only a layout signal. Cover complete/partial
anchoring, browser boundary clamps, below-line growth/contraction and input whose
native scroll has not yet been adopted, without replaying event deltas.
Also combine range growth/contraction with continuing native motion in the same
gesture: range changes alone must not reject actual scroll progress.
`scripts/test-live-caret-continuity.ts` also covers input whose virtual height
correction changes the scroll offset while the physical caret stays in place,
with and without a separate `beforeinput` event. Compare successive measurements
so accumulated normal typing scroll is not mistaken for a new correction.
Retain normal wrapping context, later layout retention and cancellation by new
navigation; supplement this contract with the original production document UAT.
IME fixtures must hit painted text or use native caret movement, then verify the
source boundary after Live marker reconciliation paints. A `display:none` source
delimiter has a zero rectangle and must never become an editor click at `(0, 0)`.

For installed-VSIX scrollbar acceptance, use an isolated VS Code profile and check
Live, Source, full Preview and split Preview in light/dark appearances, including
Default and GitHub Preview presets. Trusted wheel input must move actual content;
drag the native thumb to both boundaries and record visible scrollbar screenshots.
Resolve pointer coordinates against the active outer Webview and nested Preview
frame. The scrolling document's content width excludes its scrollbar, so use the
Preview viewport width when targeting that scrollbar. Grab the thumb rather than
the platform arrow buttons, and remeasure after virtualized content settles.
Programmatic scroll assignments may prepare a case but cannot prove dragging.

## Decorations and editor history

`test-live-decoration-history.ts` counts baseline comparisons and full rendered-block
discovery during accepted large Source/Live input. Both stay behind the primary text
frame, including its first two animation frames; settled summaries must still describe
the actual change. The real DOM keydown path must not request the full HTML block
list to decide whether the current selection needs source editing. A real collapsed-code
pointer click must not invalidate unrelated canonical Markdown presentation. Existing
exact undo/redo, pending-input mode changes and widget-position checks remain required.
Its forward/reverse trusted-wheel slice crosses real Live presentation windows,
rejects rebuilding their unchanged semantic overlap, and compares every changed
window with a complete authoritative render. Lists, tables and other multi-line
roots use semantically expanded bounds; raw line-band overlap is insufficient.
The same gestures run over small-complex and larger documents with the same
reading prefix. Warm window changes bound rich-block boundary reads and new
placeholders independently of distant content. Source projections reuse the
immutable text/structure and renderer-availability receipt; the discovery
contract checks HTML editing, selected math, changed renderer receipts and the
conservative path for integrations without such a receipt.
`test-live-scan-budget.ts` also checks the actual CodeMirror height-comparison mode
(`minPointSize=0`): shared offscreen widgets must not pull ordinary marks into that
comparison. Preserve point semantics and the combined height summary when mapping
partitioned ranges, including edits with no widget offset changes.
An anonymous full-length parser placeholder must not expand a Live presentation
band to the whole document. Cold Live must wait for matching Worker presentation
facts before creating rich widgets. Syntax readiness alone is insufficient: publish
the final Live decoration value before uncovering the initial editable surface.
The delayed-Worker regression in `test-background-markdown-structure.ts` checks
this without a foreground full parse; `test-mode-wrapped-line-position.ts` checks
the first visible heading geometry and immediate trusted click/first-digit input.
Do not add a post-reveal settling delay to make that first input pass.
Paint tests explicitly activate their own page and require visible document state.
Frame waits have a deadline and report whether the page still executes JavaScript,
its visibility and mode, so a stopped compositor and a blocked renderer are not
both reduced to an opaque three-minute protocol timeout.
The nested Markdown fixture must use the actual View decoration providers, since
single-layer synthetic ranges do not catch height-summary propagation through
joined layers. Shifting one control must retain unchanged line-point chunks.
Caret clicks must not toggle the descendant drag-cursor override; real drags must
still enable it and clean it up on release.
Local input also fixes one proven Markdown syntax snapshot for nested readers;
successive projected footnote reads must not repeatedly extend embedded parsers.
Cover nested, middle and trailing Enter through settlement, compare later widget
offsets and source lines against a complete build, and undo exact text. A newline
that introduces a global reference definition must invalidate its outside users.
Large Live pointer input must delay cold code highlighting until caret frames
have yielded, resume afterward, and cancel the pending retry on destruction.
Also cover an internally complete parse whose published tree is still partial;
the first input must not retire its complete presentation. Footnote continuation
line metadata must match an independent new-state parse, including numbering and
reference targets. Explicit line jumps must show their real target without a
full Live rebuild, while pure geometry effects retain accepted presentation and
unrelated resource effects still invalidate it.
First caret selection can also publish an already completed internal parse.
Cover that coalesced publication with frontmatter and distant footnotes, compare
the selected canonical presentation with a complete build, and verify that its
local readers do not advance embedded parsers. Incomplete or unproven syntax
must retain the authoritative fallback.
Also check completed syntax publication on the next microtask without source or
canonical-presentation changes or another full Live build. This path must use
the public zero-budget parse publication API and cancel on View destruction;
unfinished syntax must not become a new Source prewarm path.

## Viewport work and virtualization

`test-preview-viewport-work-budget.ts` exposes the browser's native scrollbar.
It checks range retention while a nearby block changes height, release outside
the iframe, exact restoration of authored styles, a release-time upward anchor
adjustment after the thumb reached the bottom, bottom retention through late
range growth and retirement of that intention by a new wheel gesture, deferred reading controls,
zero-size code typography, copied source after a preserved-frame update, and
bounded geometry inside a 150-note footnote section. Its parser contract compares
the browser's canonical HTML across UTF-16, entity, code, table and MathML chunk
boundaries, including superseded writes and repeated cancellation.
The bottom-retirement case uses a laid-out tail outside lazy prose overscan,
requires a trusted wheel receipt and actual movement away from the bottom, then
checks real 700px range growth and the unchanged 3px position bound over fourteen
frames. A native end clamp caused by shrinking skipped prose is not evidence
that an old bottom intention survived the wheel.

For changes to large Preview loading or positioning, the bounded variants
`test-preview-loading-reuse.ts --large`,
`test-source-preview-late-layout.ts --large`,
`test-mode-roundtrip-reveal.ts --large` and
`test-preview-navigation-continuity.ts --large` exercise the actual size policy
and sliced parser. Their ordinary variants retain the existing gate membership.
Run native VS Code measurements separately from other browser tests. Start the
measurement after profiler activation and stop it before profiler teardown;
those diagnostic operations can themselves pause animation frames. Retain actual
trusted pointer receipt and visible scroll progress separately from CDP command
delivery. A missing pointer event is an invalid drag sample, not evidence of a
successful or slow product gesture.

`scripts/test-long-document-scroll.ts` exercises the production Webview in Live,
Source, Preview and split views, using shared visible-content witnesses in both
scroll directions. The targeted viewport gate uses a bounded rich-document fixture
and verifies that unchanged tables retain their measured height, including the
first mounted geometry after virtualization before queued row sizing completes. For a reported
local document, use `--document=<path>`; `--full` requires reaching both boundaries,
and `--gesture` checks continuous native mouse scrolling. Full traversal follows
the [long-run authorization policy](testing-workflow.md#long-run-recommendation-and-authorization).

## Preview pending code updates

`scripts/test-preview-code-update.ts` runs the production Preview controller with
only the external Shiki grammar loader held at deterministic boundaries. It
checks atomic source/color commits when two blocks finish separately, newer
revisions, removed blocks, hidden Preview, appearance and source-coloring
changes, and disposal. Token completions must not parse the whole document
again. A garbage-collection check ensures pending blocks do not retain the
parsed full-document tree. The existing production reading-surface, viewport
anchor and mode-transition tests cover the real Shiki/browser integration.
The pending-code test also checks that prose revisions retain the themed DOM
and selection of unchanged, structurally matched code while updating source
mappings. Same-text language changes and theme replacement must still recolor.
The pending-code test runs in the full browser suite.

`scripts/test-preview-code-copy.ts` runs the production Preview controller with
real clipboard reads and writes. It covers exact fenced and indented code,
Mermaid source and LaTeX expressions, including diagram redraws and fitted math,
selection, keyboard activation, successful and failed feedback, language/theme
changes and incremental rendering. It also checks that HTML, PDF and Word export
inputs contain no reading controls or tooltips, and generates PDF/Word smoke
artifacts. Run this focused check for Preview copy changes; it also belongs to
the full browser suite.

`scripts/test-indented-code-blocks-production.ts` checks Live/Source indentation
entry, Shift+Tab and Backspace exit, exact space/tab and container continuation,
empty-Enter exit, Shift+Enter blank code rows, literal multiline paste with
retained prefixes, internal empty-line exit and undo/redo. Explicitly indented
trailing blanks remain part of the editable code surface even though Markdown
excludes them from its syntax node. Ordinary and 9,000-line documents sample
the first painted input frame for caret, scroll and line-number stability.
Native caret checks inspect screenshot pixels inside structural prefixes, at
payload boundaries and beside the first-row toolbar, including real clicks.
The existing light/dark palette, wrapped layout, document gutter, selection and
copy checks remain part of the same contract and the targeted rendered gate.

## Editor startup and loading

`scripts/startup-presentation-checks.ts`, called by the startup contract, serves
the real static shell and emitted modules with held shell/editor responses and
delayed Preview rendering. Ordinary and production-large Live/Source/Preview
cases with opaque and alpha Host backgrounds retain the original loading element and spinner, cover the document and
outline at one stationary width, and expose an interactive surface in the first
uncovered sampled frame. Preview remains covered past the former initial-paint
fallback. These cases cover Chinese/dark and English/light, keep the final
outline width, verify that the first Live/Source keystroke retains the complete
document and reaches the Host, and bound pre-init canvas color sampling to zero:
actual Host settings own the first document palette. Custom document colors must
not recolor the startup background, label or spinner in any sampled loading frame;
loading screenshots must retain the initial composited background pixel even
when the native Host background is translucent;
the accepted document must already use its configured background. Screenshots
and frame evidence are written to
`.local/test-artifacts/startup-presentation/`. Native installed timing remains a
separate boundary; held-resource timings are not startup performance claims.

`scripts/startup-failure-checks.ts`, also called by the startup contract, uses
dense windowed documents whose first viewport needs blocks beyond the initial
manifest. Persistent and single block failures must reveal the terminal error,
retire startup feedback, and stop automatic requests and repeated logs. It checks
fresh mode retry, an in-place line-height refresh that retains its iframe and
reactivates block mounting, and failure during trusted reading after a successful
retry. Canceled block success/failure must leave Source interactive and converge
without late covers or logs. Artifacts are written to
`.local/test-artifacts/startup-failure/`.

The loading-presentation sampler treats a temporarily missing iframe root as
unready and continues sampling; its original visible-content and four-frame
handoff assertions remain required.

The regression and release gates run `scripts/test-panel-session-ready-init.ts` and
`scripts/test-editor-startup-load.ts`. The first checks that concurrent Webview
`ready` messages share one `init`, a later `ready` can retry a lost delivery,
and Markdown uses LF even when the file uses CRLF. The second opens the
production Webview directly in Live, Source, and Preview, then waits for the
document text on the active surface. In Preview, the test also requires the
loading status to clear and the rendered document to exist. A selected mode
button alone does not prove a successful load. The startup check also reopens
all three modes with the actual Webview state written during initialization,
then with a manual mode choice that must override Host initialization. It covers
default/custom layout settings and verifies that initial settings do not save a
temporary default mode as a user preference. Source's optional side-by-side
preview is covered by
`scripts/test-source-side-preview.ts` in the production browser matrix.
`scripts/test-source-preview-mode-transition.ts` exercises the same production
entry with ordinary and windowed Preview documents. It holds the full-layout
response, checks that Source and unfinished iframe content remain hidden behind
immediate loading feedback without a blank interval, then verifies
cancellation, stale completion and successful round trips without text loss.
It runs in the source-side-preview contract and the release browser suite.
Build the production assets before running the startup contract directly. Its
module-preload case holds the actual shell script response, requires the editor
module to be fetched independently, and verifies that Source mount reuses that
one module without constructing an editor before initialization. Installed
startup checks retain the content, focus, loading and first-input boundaries;
the preload is preparation only, not permission to reveal an unready surface.
`scripts/test-mode-roundtrip-reveal.ts` checks Live → Source → Preview → Live
with a viewport table whose row layout is deliberately delayed. The first
visible Live frame must already contain content and the table's final height;
this check runs in the core quick, regression, targeted table/viewport, and release gates.
`scripts/test-preview-transition.ts` tolerates a temporarily absent iframe body
while polling readiness. It establishes interactive Live readiness before the next
case; rapid Preview/Live cancellation still must restore interactivity within 150ms.
The slow-image reveal bound remains 260ms and measures the trusted click through
the actual visibility mutation in the browser, excluding automation transport.
`scripts/test-mode-transition-matrix.ts` checks both six-step mode cycles with
Source's split preview on and off. It covers paragraphs, tables, code blocks,
successful and failed Mermaid renders, images, math, HTML/quotes, and nested
lists in the viewport. Every painted frame must retain visible content, the
first revealed editor frames must keep their geometry, and the 95th-percentile
switch-to-ready time must stay
below 300 ms in the production browser harness. Run it for mode-transition
changes and as part of the targeted viewport and release browser suites.

`scripts/test-viewport-anchor-production.ts` also runs in the full browser suite.
It checks semantic reading-band position and proportional rendered-block progress
across modes, every visible transition frame, and Preview selection/focus through
late resources, external revisions, and disk reloads. Same-surface captures inside
paragraph whitespace must preserve the gap; cross-mode checks do not require
identical raw pixel offsets for differently sized rendered blocks.

The controller contracts check that late block layout preserves an in-flight
navigation target instead of replacing it with a nearby reading line, alongside
new navigation, input, disposal and read/write measurement boundaries.

`scripts/test-preview-loading-reuse.ts` holds the initial Preview iframe load after
its Host response. It verifies that activation reuses that presentation while
changed text, forced refresh, failed-response retry, and disposal retain their
behavior. It runs in the full browser suite; the regression startup test also requires
one Host render when opening directly in Preview, with the configured language
and font size already applied to the initial request. Force-failure retry is
checked both before and after the retained iframe becomes ready.

For final installed-VSIX acceptance, use an isolated VS Code profile and open
a Markdown file in each saved mode after both closing its tab and restarting
VS Code. Confirm that the content is readable and interactive without changing
modes. This native check complements the browser contract by exercising the
actual extension Host/Webview startup handshake.
Install the artifact with the official `code` CLI into the isolated extensions
folder. Loading extracted VSIX files through `--extensionDevelopmentPath` can
select development-only source styles that do not belong in the package. Run
cross-process persistence checks in a normal host: `--extensionTestsPath` uses
in-memory storage. The extension test host remains suitable for in-session
automatic-save, document synchronization, and cursor assertions.
Seed a saved mode with an actual mode change before quitting; selecting the
already active Live default does not create an explicit stored preference.

The full-document endurance runner keeps the curated operation set for its
original acceptance fixture. For other Markdown documents it discovers unique
edit targets by structure, samples up to eight per category across the document,
and mixes forward and shuffled traversal. Its report lists available/selected
targets and locations that could not be addressed safely. This is sampled editing
coverage; the subsequent production scroll-integrity pass traverses the document.
Duplicate text and unsupported shells are reported rather than counted as tested.
Custom fixture-specific phases still require their matching curated document.

`scripts/test-preview-code-highlight-layout.ts` exercises the production Preview
renderer and Shiki projection in Chromium at three widths and both appearances.
It checks source text, theme changes, viewport deferral, scrolling, resizing, and
full-document projection. CDP layout counts enforce bounded layout work during
projection without relying on machine-dependent elapsed-time thresholds. Cold
reading projection additionally yields between batches of at most two fences,
retaining complete source and the uncapped full-document path. It runs
in the appearance pack, highlight suite, and full browser suite.

`scripts/test-source-lightweight-shiki-lifecycle.ts` checks shared highlighter
ownership and hidden-editor revisions through the production editor. Hidden
editors keep previously presented fences warm across source, language, and theme
changes and prepare at most one unseen block per document revision. Token refreshes
must not restart this preparation budget. Reveal must color the latest
visible content, and another visible editor must keep working independently.
Performance comparisons must include the first return to Live/Source and a single
large fence, with Preview source coloring both enabled and disabled. Include a
hidden editor measured after resizing, then external introduction of supported code,
both into plain text and after an already cached block. Reduced background work
must not conceal a new mode-switch delay.

`scripts/test-source-syntax-stability.ts` holds the real token runtime at its
asynchronous batch boundary. After successive edits, newly visible unchanged
Source text must retain its last completed colors and font styles. Edited text
must discard obsolete formatting, and the latest tokens must replace the retained
projection when ready. The bounded check belongs to the regression, appearance and
viewport packs and the release browser gate.

`scripts/test-shiki-highlighter-lifecycle.ts` also checks completed token reuse
between editor and Preview when language, exact source and all Shiki theme inputs
match and each highlighter has requested only that one language bundle. Mixed
language histories remain independent because lazy embeddings and injections can
change token output. Reuse still loads the recipient grammar. The surfaces retain
independent consumers, generations, cancellation and bounded caches. Tests cover both completion orders, differing inputs, pending
retirement, last-consumer release and replacement. `scripts/test-highlight.ts`
checks real token colors when the two surfaces match, diverge and match again,
and when only one surface has preloaded an embedded language.
Measure large-fence updates alongside first mode entry and retained heap; reuse
must not shift the work into a later mode transition.

`scripts/test-live-code-reading-production.ts` belongs to the release browser
suite and the rendered/viewport targeted plans. It exercises ordinary and bounded
documents through trusted continuous wheels. A new short block in a warm language
must prepare and become colored before scrolling stops. The approach begins
outside the shared cache band, and a nearby cold language can prepare in the
Worker; oversized fences and content beyond them remain deferred. It retains the document text and
the reading witness throughout coloring, with timing reported diagnostically.
The driver acknowledges each trusted wheel receipt and verifies token dispatch
inside the native gesture window; CDP command completion and idle work alone
cannot acknowledge the contract.

`scripts/test-live-resource-preparation-production.ts` starts continuous trusted
wheels without waiting for resources. Ordinary and actually optimized mixed
documents must show code, decoded images, formulas, tables and HTML while moving,
with a bounded first-entry delay. Its fresh cold Python language must dispatch
before entering the screen; distant code is a negative control. Local images
have a fixed network delay and no HTTP cache, so downloading a resource again
when cloning for display cannot silently pass. The image layout and resource
pool contracts separately retain independent simultaneous presentations,
undecoded-clone geometry, cancellation, external changes and bounded ownership.
The background-Shiki contract separately checks that worker failure, pending
grammar loading and disposal cannot report a reusable language; the lifecycle
contract keeps the main-thread fallback out of scrolling preparation.

`scripts/test-export-fence-highlight-reuse.ts` runs the bundled renderer in Node
and observes the real fallback highlighter. It checks reuse after prose changes,
code/language invalidation, custom-highlighter isolation, error retries, bounded
entry count and text payload, oversized-entry bypass, parent-document release,
and repeated sanitization.
It runs in the unit suite. Performance comparisons must separate first rendering
from later revisions and include both many small fences and a single oversized
fence; cache reuse does not promise faster cold starts or oversized highlights.
