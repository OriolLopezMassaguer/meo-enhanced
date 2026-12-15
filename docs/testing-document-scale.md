# Document-scale scenarios

Follow the [daily repair loop](testing-workflow.md#daily-repair-loop) and
[document-scale coverage](testing-workflow.md#document-scale-coverage) when selecting cases.
[Long runs require separate authorization](testing-workflow.md#long-run-recommendation-and-authorization).

- [Reading and first paint](#reading-and-first-paint) and [Mermaid cold start](#mermaid-cold-start)
- [Resource preparation](#outline-math-and-resource-preparation) and [packaged assets](#packaged-resources)
- [Search and table editing](#search-and-table-editing)
- [Review and history](#block-preview-review-and-history)
- [Lists](#quotes-and-lists), [line numbers](#theme-and-line-numbers), [math](#math-layout) and [input](#input-links-and-preview-geometry)

## Reading and first paint

`scripts/test-live-reading-paint-production.ts` jumps to the document end and
reads upward with trusted wheels in ordinary and actually optimized editors.
A controlled prepared resource refines its offscreen height from 300px to 120px
through the production reading-window owner. Compositor JPEG frames are matched
using stable body ink, with explicit confidence and minimum observation checks;
reverse painted jumps must be absent, source text stays unchanged, and the large
case must actually hydrate the prepared resource. Failure-adjacent images and
motion evidence are saved under `.local/test-artifacts/live-reading-paint/`.
This checks painted continuity independently of DOM measurements sampled before
CodeMirror's write phase. It belongs to the rendered/viewport targeted plans and
the release browser suite.

`scripts/test-live-viewport-content-production.ts` samples actual table cells,
formula HTML, Mermaid SVG, HTML bodies, code actions and task checkboxes during
continuous trusted wheel input, rather than
only checking their visible shells after scrolling settles. Ordinary and
optimized cold/warm cases move the reading band within one retained list root;
the giant-list and quoted-list cases also bound line reads and iterated rows
during that movement. The
contract belongs to the rendered/viewport targeted plans and release browser
suite. Its idle approach lies inside the bounded SVG cache window: the first
Mermaid pass now retains the same in-gesture content/blank bounds as warm and
reverse reading. The existing 800ms stopped-gesture observation remains.
The separate indivisible cold-engine jump in `test-preview-mermaid-runtime.ts`
still requires generation to yield until the actual native gesture ends. Offscreen presentation
continues to use the existing window and resource budgets.

`test-mermaid-diagram-presentation-production.ts` pairs ordinary and optimized
idle preparation with a trusted first wheel approach, preserving the distant
negative control and DOM observer retirement checks. The Preview runtime suite
checks an unmounted diagram's idle SVG preparation, cached approach during wheel
motion, stable cache identity after chunk mounting, and at most four data reads
without enlarging the mounted window. Existing held-pointer, theme, source update,
cancelled/hidden and deferred commit cases remain in that same owning suite.
`test-preview-reading-work.ts` bounds both presentation and idle-cache ranges.
These additions retain their current release registrations; native smooth-scroll
continuity is checked separately by the existing production scroll contracts.

## Mermaid cold start

`test-mermaid-reading-generation-production.ts` starts trusted wheels immediately
with the real cold engine, a wide 40-node nested flowchart and a tall 16-node flowchart,
and ordinary/windowed Live, Preview and Source split. The natural cold-start wide
graph must show SVG nodes during motion within 500 ms of entry. For the forced
cold-start tall graph, run six independent cold browser sessions per mode and
document size. Each group needs at least five samples within 500 ms and all six
within 1000 ms. Record all six timings for each group, including any over 500 ms.
Every sample must show the graph during motion. Display preserves following text
geometry and performs no scrollTop writes
after the first wheel. Temporary box constraints retire through the existing idle
owner. The actual SVG projection retains its first scale through that release;
tall graphs are temporarily clipped in their smaller reading box and fully exposed
after settlement. The tall fixture holds the real engine entry request until the
box enters the viewport, so offscreen preparation cannot bypass the transition;
dependent chunks load through the browser's normal resource path. The wide fixture
retains its natural preparation path. Motion and settled screenshots
accompany per-frame evidence. Use `MEO_MERMAID_READING_REPORT_DIR` to save a
focused recheck alongside earlier reports. The packaged
module/reference parity test separately checks that cooperative DOM work preserves
the official renderer's complete geometry under CSP and offline loading.

## Outline, math and resource preparation

`test-outline-large-startup.ts` protects bounded in-app outline DOM independently
of the complete heading model. It pairs Live/Source startup, Preview roundtrips,
ordinary/large replacements and growth across the outline threshold. Trusted
outline wheels must reach the last heading without mounting the full tree;
navigation, sibling metadata, hierarchy, retained focused rows and native Tab
crossing remain required. `test-outline-scroll-sync.ts` also checks hidden locale
changes, exact range retention and superseded pending projections. The process
contract in `test-outline-tree.ts` counts outer syntax visits through the actual
heading extractor while retaining rich, nested and Setext heading semantics.
These additions keep their existing browser/targeted and unit registrations.

`scripts/test-preview-rendered-actions.ts` updates a LaTeX-delimited formula in
the retained Preview document, then clicks its rendered text. Ordinary and
actually windowed light/dark fixtures require unchanged formula HTML and no
clipboard write from that click, bounded mounted blocks, and working PNG copy
through the separate control. This catches action nodes being reused as formula
text while retaining their old event listeners. The contract belongs to
`test:browser` and the rendered targeted plan.
It also changes the same source block between Mermaid, math and ordinary code
in both document sizes. Each accepted result must expose only its own controls,
and a trusted source-copy click must copy the current block's exact contents.

`scripts/test-preview-deferred-math.ts` pairs a short complex non-windowed
document with the existing large fixture. Both use the existing structural work
budget for nearby resources; a small simple document and standalone exports stay
complete. A held native gesture must defer new formula generation, then visible
formulas appear in bounded batches after release. Arriving real Shiki tokens must
also pass through that same reading queue. Existing formula DOM, exact copy,
hidden/reveal behavior and atomic changed-formula commits remain required.
`test-preview-code-update.ts` adds an actually bounded non-windowed case to the
pending-token matrix, preserving old code until its replacement tokens are ready.

Nearby resource preparation uses the existing owning suites. The process-only
`test-preview-reading-work.ts` also bounds height-based preparation and visible
resource priority in both reading directions. `test-preview-viewport-work-budget.ts`
checks actual iframe observations before entry, a narrow pane, height changes,
pause/resume and listener retirement, with an implicit-root negative control.
`test-preview-deferred-math.ts` requires formulas to finish outside the visible
viewport during continuous trusted wheels while retaining its held-pointer and
bounded-batch checks. These additions keep their existing release registrations;
the production Live-content and native-scroll suites retain their full budgets.
The native-scroll suite also crosses cold formulas, branched Mermaid flowcharts, code colors and images in a
resource-rich bounded document with the same distance, reversal, native-motion
reading-witness and selection bounds as its prose cases. Each resource height
correction must begin at the fully reached native destination; post-motion
reflow is accounted separately from motion and may expand between paragraphs.
The image resource
pool suite holds decode completion and cancels it through the production loader.

The resource-rich native-scroll fixture establishes ready nearby flowcharts before
its static fine-motion baseline. Cold-window checks retain all native distance and
reading-witness bounds, using the actual wheel receipt to distinguish earlier idle
reflow from writes after input delivery. Mermaid preparation shares reading-work
admission without an empty anchor transaction; its eventual DOM commit still uses
the same viewport owner.

The reading-work contract also requires blocked results to retain pending state
without requesting another frame or entering an empty viewport transaction.
The deferred-math browser contract counts the owning callbacks during a held
pointer and retains its original release, continuous-wheel and batch assertions.
The Mermaid runtime contract primes six cached diagrams, then checks no engine
lease, initialization or generation on reuse, awaited two-diagram commits,
gesture restart between batches, theme invalidation and retirement. Deferred cold
cases use uncached diagram sources, so cache hits cannot bypass their intended
hold. `bun scripts/test-preview-mermaid-runtime.ts --preview-only` selects its
Preview/resource cases for focused work; the default release invocation retains
the independent cold Live scrolling case as well. That case also checks the
actual viewport owner's state when cold generation starts. The viewport-controller
contract verifies one shared idle deadline, renewed wheel/native momentum,
cancellation and destruction; pending resources do not poll every frame.
The production presentation contract separates distant virtual geometry from
nearby preparation before entry. Mermaid control fixtures establish a floating
header with a trusted outer-document wheel and observed viewport movement when
the initial caret admission leaves its inline header visible; input and painted
control assertions keep their original scope and deadlines.

`scripts/test-preview-reading-work.ts` belongs to `test:large-document-budget`
as a process-only deterministic contract. It checks one shared admission budget,
latest-key coalescing, bounded ready-result batches, continuation fairness, atomic
turns, cancellation, failure cleanup and settled completion promises using a
virtual clock. The existing Mermaid runtime regression defers accepted commits
to a later frame and requires complete SVG results before render completion.
The image-actions regression also holds a decoded windowed image behind an
active gesture, hides Preview before admission and verifies the accepted image
survives reopening. These checks supplement ordinary/complex/large math and code
coverage; they do not certify physical input-to-paint latency.

`test-viewport-controller.ts` compares the first linked gesture after an input
hold with compositor movement before and after event delivery. Exact and windowed
maps must produce identical results in both directions, preserving accepted
native caret scrolling while retaining passive wheel observation.

## Packaged resources

After changes to packaged syntax engines or Webview resource loading, run
`scripts/test-vscode-resource-loading.ps1 -CodePath <Code.exe>` against the
production build. Its disposable native profile checks real VS Code resource
routing, distinct Live token colors, Source preparation, full/side Preview,
typing and undo/redo with complete saved-source equality, diagrams and formulas.
It pairs an ordinary document with an actually bounded document above one MiB
and requires one shared binary load per Webview. Its bundled
`test-vscode-resource-loading.cjs` probe also clicks the real toolbar Save and
uses Ctrl+S after undo/redo, then compares the target revision and exact disk
bytes for both ordinary and larger documents. A successful native save at the
requested version remains successful when only the optional comparison baseline
is too large; rejected saves, version changes and ordinary read/mismatch errors
remain failures. The regular
`test-background-shiki-production.ts` browser contract also disables Worker
resource fetches and retains failure recovery, cold/warm large-document work,
cancellation and disposal. HTTP CSP tests alone do not cover VS Code's proxy.
The native large-document entry also exceeds the Saved Revision read budget;
`test-panel-session-ready-init.ts` locks down unavailable comparison resolution,
explicit retries and recovery without a self-triggering disk-read/publish loop.

## Search and table editing

`scripts/test-webview-search-controls.ts --selection-entry-only` covers search
entry through the actual Webview and native shortcuts in ordinary/optimized
documents. Ctrl+A selects the active native cell without selecting the outer document;
replacement, undo/redo and Source full-document selection retain their scopes.
A stale native cell range cannot override the current body selection; toolbar
focus borrowing retains the accepted cell. The selection/query matrix,
repeated Find, close/reopen, single-line whitespace, multiline rejection and mode
changes retain source and the actual derived-work policy without scanning all
cell inputs. The full owning suite also covers selected/empty Preview entry and
light/dark panel geometry; window-return input selection remains owned by the
existing focus-return contracts. The helper runs in the default browser suite.
`scripts/test-input-focus-return-production.ts --only=inputs` runs the complete
Live/Source/Preview input-return and document-handoff cases without repeating the
independent table activation matrix. The default release invocation retains both.

`scripts/test-table-cell-editing-production.ts --entry-regressions-only` pairs
ordinary and actual optimized work budgets for rapid text/space input, delayed
diagnostic presentation, retained textarea identity, commit and undo/redo. It also
checks the growing native text range before pointer release when entering a cell
from the document body or another cell, then its accepted textarea selection.
The complete contract remains in the table editing and browser release suites.

`scripts/test-table-cell-editing-production.ts --line-presentation-only` checks
that single-line lists, tasks and quotes follow the same marker visibility rules
as multiline cells. Both document sizes exercise pointer entry, body selection,
caret movement into the marker, visual wrapping, whole-cell source editing and
undo. A plain single-line cell witnesses the native editing path.

`scripts/test-table-cell-editing-production.ts --typography-only` measures
the first-line checkbox center in wrapped and unwrapped tasks, including nested
bullet and numbered markers, in reading and editing states. The ordinary dark
and optimized light cases change font size and line spacing through the existing
viewport owner. Table text and the native input follow the document line height.
Reading rows shrink with smaller line spacing. The full production table editing
contract includes this slice.

`scripts/test-inline-syntax-boundaries-production.ts --local-source-only` checks
local source in ordinary and actually optimized Live prose and table cells.
Caret interiors, endpoints and shared boundaries reveal the active fragment and
its enclosing formatting and link syntax, while siblings remain rendered. It
also checks directed selection across fragments and lines, narrow-window drags
before and after release, exact source offsets, mouse-to-source mapping,
reference target updates and the table row height minimum.
`test-html-break-rendering.ts` and `test-table-cell-editing-production.ts`
check that the active logical line displays its terminating tag and retains the break.
The default inline syntax suite includes the local source check.

The same table-editing owner supports `--height-only` for rendered/source row-height transitions.
Ordinary and actually optimized documents check compact long-link previews,
held-pointer and Tab handoffs within one row, stable cross-cell drags, taller/shorter source editors,
image entry baselines, deletion without a historical height maximum, and accepting
the old cell's latest preview before sizing its neighbor. Both native content
sizing and the unsupported-feature measurement fallback use the production CSS
and input owners. The same cases measure row growth and shrinkage during repeated
column drags in reading and editing states, and check that Alt+Up and Alt+Down
keep the moved source editor and its neighbor at their respective content heights.
An ordered list item with an inline image retains its reading height when its
logical line shows source. Resizing that column while editing reflows the image's
reading height at the new width.
The layout cases cover ordinary documents, optimized documents, and a windowed
table with an editable header. The default table-editing invocation includes
these cases.

## Block preview, review and history

`scripts/test-document-block-preview-idle.ts` exercises the production optional
block adapter with small and many-code-block preview DOMs. Absent, panel-only and
disabled renderers perform no code-block scans after DOM mutations; enabling a
renderer mounts existing content, retains its DOM, and disabling it restores the
original source. This isolated browser contract requires no companion extension
and belongs to `test:browser`.

`scripts/test-preview-image-actions.ts` covers ordinary and actually windowed full/side
Preview in English/light and Chinese/dark. Native pointer and keyboard actions check
image refresh without Markdown rerendering, retained images and painted reading anchors
during delayed loading, failed-refresh feedback and retry, linked-image navigation,
unchanged authored link children, authored HTML sizing, window eviction/remount, modal focus and mode cleanup. Image
fullscreen has exactly four viewing controls in both Preview and Live; Live zoom,
pan and reset remain covered by `scripts/test-image-layout.ts`. The new contract belongs
to `test:browser` and the rendered targeted plan, with browser-exclusive execution.

`scripts/test-changes-review-consistency.ts` covers silent pending summaries,
retaining zero/nonzero results, equal-count baseline changes, manual snapshot replacement,
failure and disabling comparison. Actual typing in Source and Live pairs ordinary
documents with the production large-document budget and real delayed diff Worker.
Every sampled input frame retains accepted counts and stable toolbar geometry,
without visible or accessible process hints. Slow comparisons do not trigger delayed menu renders.
Set `MEO_TEST_SCREENSHOTS` to a local output directory to capture English/light and
Chinese/dark pending menus during that focused run.

History navigation must also survive a completed CodeMirror height-map measurement
after its finite reveal frames have settled. `test-viewport-controller.ts` covers
that ordering and verifies that input, user scrolling, a newer navigation and
disposal immediately retire the old destination. Keep the full-document endurance
history sequence and its original focus, visibility and frame bounds when fixing
this path; increasing a global settling delay does not establish late-layout ownership.

`test-navigation-reveal-production.ts` pairs Live/Source and actual ordinary/optimized
Worker paths for offscreen Undo/Redo, visible edge targets, ordinary native requests,
search, line jumps and edge Enter. A fixed plain-text fixture must reach its destination
without a preliminary nearest-edge placement followed by a context/center placement.
Continuous DOM observation records scroll positions; compositor PNGs independently
require surrounding text throughout the move. DOM reads before CodeMirror's measure
are diagnostic, not proof of a painted blank frame. The paint negative control hides
text only between frames and must fail, even though final content and positioning
recover. Native scroll ownership follows the pending request until it is consumed or
replaced, rather than expiring after a microtask. A final controller write accepts the
new virtual viewport before paint, without waiting for a later native scroll event.
The contract belongs to release browser and targeted history/search/viewport gates.

## Quotes and lists

`scripts/test-empty-quote-caret.ts` checks native caret pixels on pointer press,
hold and release; a correct document/DOM selection alone cannot prove correct
caret paint. Its `--held-only` slice covers the minimal `>\n` case, nested/list/alert
quotes, Source, input/history and drag selection with actual ordinary/optimized
budgets. Inactive glyphs stay hidden while their native caret boxes remain usable.

`scripts/test-live-composite-lists.ts --body-hit-only` checks actual character
clicks against document/native selections and coordinate mapping in nested
list/quote bodies, including tasks, wrapped text and Source. Ordinary/optimized
paths also retain body drag selections, native input/history and checkbox controls.
Empty prefix widgets must expose a text-row rectangle so coordinate search can
reach the following body rather than stopping at the widget boundary.

`scripts/test-list-layout-interaction.ts --paste-only` samples the paste frame
and subsequent animation frames while ordered prefixes grow or shrink. Ordinary
and optimized paths cover wrapped, nested, quoted and task items, native paste
with inline HTML, unchanged node identity, history and Source/Live roundtrips.
The source revision, marker widget and hanging indent must stay coherent without
a transient body collapse. `scripts/test-html-content.ts --paste-only` pairs both
budgets for block/hidden/sibling HTML, trailing blank lines, native/plain paste,
source editing exit and history. Deferred parsing retains the paste intent in the
HTML editing owner; a newer selection/input retires it. A multiline insertion's
own preview height must not scroll already visible preceding prose.

## Theme and line numbers

For semantic UI colors, `test:theme-inheritance` covers shared surfaces, neutral
text and icons, switch states, cached palette reuse and invalidation when the
base surface changes. It also checks that unrelated native menu colors cannot
recolor the palette. `scripts/test-webview-search-controls.ts` covers empty,
typed and cleared inputs, inset clear-button geometry and hover feedback in
light/dark appearances; the panel close action retains toolbar button styling.

`scripts/test-source-active-line.ts`, included in `test:theme-inheritance`, checks
that ordinary, quoted, and fenced-code Source lines use the native
`editor.lineHighlightBackground` without a rectangular shadow, border, or outline.
It covers Light/Dark 2026, custom translucent colors, and transparent backgrounds.

`scripts/test-line-number-rendered-block-stability.ts` runs in the regression, targeted
viewport, and high-risk browser gates. With real Mermaid, KaTeX and fonts, it
samples every animation frame while typing and deleting above rendered blocks.
Unchanged preview heights and all downstream line numbers must stay stable;
a settled final frame alone cannot pass this contract.

`scripts/test-display-math-gutter-paint.ts` also replays held-key input at about
30ms intervals in formula source and inline code, across Live/Source and narrow
quoted layouts. It compares source content and native gutter DOM rectangles
after each frame's callbacks, without CodeMirror geometry queries that would
flush pending measurements and mask a one-frame mismatch. The rendered-source
gate includes it so both retained and changing preview heights are checked.
It also covers browser composition input, saved/agent baselines at 120%/150%
scale and actual screencast pixel alignment during changing formula fitting.

The [line-number layout contract](line-number-layout.md) defines numbering,
geometry, caret and lifecycle invariants. `test-line-number-layout-contract.ts`
checks first-frame split projection, caret-relative numbering in Mermaid/HTML,
setting changes, typing, resizing and font changes. It also checks cold
ATX/Setext heading-number alignment through real Markdown Worker
publication, native input/undo and offscreen remounts in ordinary and optimized
documents, including a deep target in the complex Markdown fixture. It and the input-frame test
run in regression and targeted viewport gates. The daily long-caret test uses
`--sampled --hidpi`: six distributed targets in a 2,112-line document, including
original-content display, rather than a full-document sweep. Empty-line caret
screenshots are included in the targeted viewport and source-diff gates.

## Math layout

`scripts/test-math-tag-layout.ts` uses real KaTeX styles and fonts to check that
equation numbers remain visible, fit inside the formula canvas and never overlap
the expression. It covers `\tag`, `\tag*`, long expressions and numbers, aligned,
align and gather environments in Live Preview/Split, Preview, Source's side
preview and HTML export, including PDF/Word formula fitting, with both themes
and narrow/wide panes. Live zoom,
reset and fullscreen are checked through their controls. This contract runs in
the targeted rendered and full browser gates.
It also checks automatic wrapping of continuous and nested fractions: adjacent
rows must retain visible clearance and fit their container in Live, Preview,
Source's side preview, HTML export and print preparation. Inline math, equation
numbers and fraction/matrix internals retain their native spacing. The matrix
covers Default, GitHub and a GitHub-based custom preset in Chinese/English,
light/dark and narrow/wide panes. Live is checked once per language/theme/width
because reading presets do not affect its layout. The Preview and side-preview
checks confirm the requested preset actually rendered. `--capture` saves narrow
Live/Preview screenshots under `.local/test-artifacts/math-reflow/`, named by
preset, surface, theme and language.
Use `--preview-only` for the focused preset display/visibility loop while
retaining the full surface matrix in the registered regression run.

## Input, links and Preview geometry

`scripts/test-live-input-path-production.ts` observes inserted text's computed
styles in the first four input frames, including IME preedit and commit. It covers
inline format boundaries, nested formats, content replacement and history replay.
Input outside delimiters must remain unformatted; invalidated syntax must release
the old formatting after the deferred refresh.

`scripts/test-link-cursor-production.ts` checks Live links in inactive/active prose,
HTML and native Markdown tables, with trusted pointer and modifier-key input.
It verifies stationary Ctrl/Meta hover, excluded Alt/Shift combinations, focus
outside the editor, window blur, plain clicks and one-time navigation in both
themes. Source links and directly clickable footnote/open-link buttons remain
covered. This check is part of the production browser gate.

`scripts/test-preview-code-update.ts` also checks style-only reading geometry.
It warms the source map, changes paragraph metrics, and captures/projects a real
reading point synchronously in `onRendered`, before ResizeObserver delivery.
Both growth and shrinkage must expose current source ranges and retain the same
scroll position. This closes the window where a queued image commit could reuse
pre-font-change geometry; asynchronous resize notification alone is insufficient.
`scripts/test-preview-deferred-geometry.ts` also releases a real pending image
below an active font reading point. Growth, shrinkage and a newer appearance
must keep that point through the same rendering opportunity; trusted wheel
input must take over, and hiding or replacing the document must retire retention.
The image transaction still uses the shared viewport path, then reaffirms the
active appearance's visual anchor before paint instead of treating that
programmatic projection as native input.
`scripts/test-preview-mermaid-runtime.ts` holds a real Mermaid resource operation
past the 20-frame appearance settling window. Hide/stay, hide/show and a style
update while hidden must permanently retire the old anchor, while the late SVG
still commits. These controller checks complement the production hidden-image
and Source Split checks; the adjacent editor is only an isolation observation.
