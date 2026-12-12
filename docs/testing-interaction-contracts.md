# Interaction checks

Follow the [daily repair loop](testing-workflow.md#daily-repair-loop) and
[document-scale coverage](testing-workflow.md#document-scale-coverage) when selecting cases.
[Long runs require separate authorization](testing-workflow.md#long-run-recommendation-and-authorization).

- [Block editing](#block-editing-and-pointer-input) and [side Preview](#source-and-side-preview)
- [Save As](#save-as-and-toolbar-actions), [focus](#window-return-focus-and-caret) and [navigation](#tabs-and-preview-navigation)
- [Wiki, links and images](#wiki-links-and-images)
- [Context menus](#context-menus-and-live-preview) and [tooltips](#tooltip-display-timing)
- [Math](#math-source-highlighting), [completion](#math-autocomplete) and [HTML comments](#html-comment-input)
- [Settings and shortcuts](#settings-typing-assistance-and-shortcuts)

## Block editing and pointer input

`scripts/test-block-editing-handoffs.ts` records compositor PNGs for every pointer
release, with a visible target and a geometry-neutral pixel marker for each of
the original 16 sampled epochs. Side-layout keyboard exits similarly require all
18 epochs. A rAF geometry read can precede CodeMirror's write in that same frame;
keep those readings as diagnostics and use the corresponding painted target for
the unchanged 2px bound. Missing epochs or an invisible target fail the check.
  Preflight capture with an editor-free page at the same resolution and marker
  cadence. If the browser drops required epochs, use a supported capture-capable
  executable through `MEO_TEST_BROWSER` (for example Chrome for Testing's
  `chrome-headless-shell`) and verify the full epoch control first. Keep the
  original frame counts, immediate input, lossless PNGs and pixel bounds; a later
  screenshot cannot fill missing intermediate epochs. Record the executable's
  version and hash separately from the ordinary browser and installed checks.
  For a combined workflow, set `MEO_TEST_CAPTURE_BROWSER` to that preflighted
  executable. The runner records a per-command `MEO_TEST_BROWSER` override only
  for this handoff contract and fingerprints both browser executables. Other
  browser contracts retain their ordinary executable, including real background
  visibility behavior that a headless shell may not provide.
Start capture before the deliberate native input, so the pending-work handoff
remains immediate; retain held-pointer DOM, source, focus and final-position checks.

The same contract covers clicking a native table cell below editable Mermaid
(both layouts), formulas, HTML and temporarily expanded code. It retains the
cell's pre-activation geometry through row sizing and the old block's collapse,
checks every painted release frame, the accepted cell focus/source selection,
unchanged text and retirement by a newer wheel gesture. Ordinary and large
fixtures assert the production size policy and actual derived-work budget.
Use `--handoff-case=native/ordinary/mermaid-stacked` for the minimal regression.

`scripts/test-live-pointer-layout.ts` clicks unwrapped/heading footnote lines
after a wrapped source reference, and enters/leaves short and wide formulas.
Ordinary and optimized documents retain the held/released pointer target in
actual compositor frames and keep formula/document gutters aligned. The checks
assert the production size assessment and actual derived-work budget.
`scripts/test-block-late-layout-handoffs.ts` uses the built Webview, Markdown
Worker and real Mermaid runtime in both editing layouts. It holds a changed
diagram's completion until after source collapse and finite input settlement,
then verifies painted target continuity, unchanged source, accepted caret and
retirement by a newer wheel. Its large fixture verifies Worker context requests
and bounded mounted DOM. Its `--neighbor-only` slice also places an unchanged
formula below Mermaid, checks every painted keyboard-entry frame against the
accepted editing geometry, and permits only pixel rounding on pointer exit.
Reading measurements include toolbar padding; editing placeholders must use
content height and must not overwrite those measurements with SVG estimates.
Both contracts belong to `test:rendered-source`.

For an appearance-only operation's `EditorState` identity check, first await the
current document's derived-work readiness, parser idle and expected large-document
policy. Replacing a fixture document can schedule its own policy reconfiguration;
keep the original state, DOM, viewport and color assertions around the isolated
CSS operation. Pending-input and cold-start cases retain their unfinished work.
Manually driven Host fixtures must also answer a replacement render requested
after settings invalidate a hidden preload. Do not wait for an obsolete payload
to paint before answering the current request; retain the reading-position and
node-reuse assertions around the accepted presentation.

## Source and side Preview

For split-preview continuity, require the colored code target to intersect the
iframe viewport before editing; cached offscreen tokens do not establish that
navigation has completed. Compare a follower with its pre-gesture position so
an old nonzero offset cannot acknowledge a new wheel. Transition waits use the
same loading-cover, inert and visibility conditions as their frame sampler,
which continues from before the action through the first visible presentation.

`test-source-side-preview.ts` also jumps directly to the cold document tail, then
samples trusted reverse and forward wheels through variable wrapped Source lines
in ordinary and windowed Preview. It checks monotonic follower frames, unchanged
text/selection, bounded mounted windows and exact heading alignment after a new
navigation. `test-viewport-controller.ts` separately changes estimated Source
prefix and line heights while retaining the same fractional reading point; both
scroll owners must use current local geometry without remeasuring the full map.
The `--footnotes-only` slice of `test-source-side-preview.ts` pairs ordinary and
actually windowed documents. Native forward/reverse wheels traverse definitions
in source order; clicks, definition edits and undo/redo retain their content.
References and backlinks keep their target, and sync-off panes remain independent.
Source/Live-to-full-Preview round trips map the current definition to its endnote
and back; body reading wins over an old definition caret. A delayed full-layout
response must yield to a newer side-layout intent. Actual requests identify their
layout and windowed path. `MEO_TEST_SCREENSHOTS` optionally captures both layouts.
`test-preview-rendering.ts` independently checks source-order side notes, shared
numbering/backlinks, complete reference-ordered endnotes and exact windowed
continuation lookup. Mode switches retain the same semantic reading anchor;
they do not enable global keyboard following or per-footnote handoff state.
The `--footnote-spacing-only` slice compares adjacent-note geometry with endnotes
in default/GitHub, light/dark and ordinary/windowed presentations, retaining
paragraph breaks inside one definition. `--footnote-reuse-only` counts render
requests through hide/reopen, Live/Source round trips and cancellation of a held
full-layout response; retained contents and DOM must remain valid.
`test-footnote-code-line-reuse.ts` bounds whole-document code scans and compares
both removal and source-slot projections with independent parsing, including
structural fallbacks. `test-preview-rendering.ts` checks that locating generated
footnote references, definitions and nested references formats no unrelated body
blocks in a production-windowed 5,000-paragraph document.

The same suite's `--collapsed-only` slice starts fresh ordinary and windowed
Source/Preview sessions around closed disclosures followed by source-positioned notes.
It samples painted paragraph positions through trusted reverse/forward wheels,
including nested raw HTML disclosures without their own source-line attributes.
Nonzero suppressed-body rectangles must never become reading coordinates;
complete source text and selection remain unchanged. The viewport work-budget
contract separately checks open/close cycles, outer/inner ownership and remounts
against the canonical renderer, alongside its existing bounded geometry reads.

For native block-action clicks, wait for `whenVisiblePresentationReady` after the
last fixture navigation and before acquiring the final control handle. A visible
box and `scrollend` may precede that navigation's source presentation; stale
coordinates can turn a button click into a source selection. Preserve actual
pointer events and the existing identity/replacement guards.

Document navigation may itself open a rendered block's source. Wait for that
presentation before operating Edit/Finish or layout controls, and locate Mermaid
toolbars by their source position rather than a label that changes on completion.
After leaving Preview, wait for the editor host to become visible and non-inert
before a separate focus/selection scenario; the active mode label precedes the
end of the covered presentation transition.
Inspect diagrams through `.meo-mermaid-svg-wrapper > svg`; toolbar icons are also
SVG elements. Completion returns keyboard focus to the block's reading target.
The Mermaid and image presentation production contracts replay replacement DOM
creation before old DOM destruction in ordinary and optimized documents. Preserve
their delayed-completion assertions: each mount owns its observers, presentation
handles and nested image cleanup, and retiring old DOM must leave the replacement
visible while rejecting late writes to the retired nodes. This includes image
groups and block/inline HTML images. For a native Host smoke check, open a document
with initially offscreen diagrams and scroll them into view before entering source;
standalone browser scrolling can miss CodeMirror's replacement order.
Retiring an old image mount must also preserve the new mount's fullscreen viewer;
destroying the current mount closes that viewer. The image layout contract retains
trusted double-click opening across the first click's source reveal and remount.
Assert a tooltip's retained identity only while its owning control survives;
replaced or moved controls must close their previous hint before a fresh hover.

## Save As and toolbar actions

`scripts/test-document-save-as-view-state.ts` checks one-shot view handoff before
native replacement resolves and when the default editor needs a later MEO open.
The first init retains mode, semantic reading position and selection with opening
memory enabled or disabled. Initial native selection must not override it.
`scripts/test-save-as-view-state-browser.ts` captures the production Save As
snapshot and verifies both the first visible frame and settled viewport in Live
and Source, including table geometry above the reading position.

`scripts/test-viewport-controller.ts` covers native smooth progress past its final
wheel event and deferred height-map updates after scrolling becomes idle. A proven
reading anchor becomes dormant rather than polling indefinitely; new input retires
it. `scripts/test-fixed-chrome-dom-geometry.ts` checks that repeated fixed-toolbar
measurements do not mutate widget DOM, while live transforms and replaced parents
still produce fresh coordinate mappings.

`scripts/test-document-save-as.ts` checks strict request/response codecs, draft
preparation, active-MEO native Save As, cancellation, failures, duplicate
requests and replacement of the old panel before completion. Same-file native/MEO
tabs in one group or split groups must keep the dialog on MEO and leave the native
source tab intact. Dispatch guards reject inactive panels, changed documents or
editor types, including focus changes during save preparation. The native command
returns no URI, so only the initiating group's resulting tab with a manual native
save receipt confirms the destination; unrelated saves, source auto-save during
the dialog and unconfirmed tab changes must not claim success. It distinguishes a
saved file from failure to reopen its Markdown target in MEO.
Native open recovery returns a successful save result and offers retry/default-editor
actions without writing again, even after the source panel closes. An undefined
native result stays quiet and does not assert cancellation. Live-Webview errors
have one owner; closed-panel failures retain native feedback.
`scripts/test-document-toolbar.ts` exercises the production toolbar order,
Live/Source undo/redo, pending native table cells, Save As snapshots and retries,
Preview restrictions, user shortcut hints and light/dark Chinese/English layouts.
The save badge projects the Host document's dirty flag, including dirty-only
events, native auto-save and undo/redo back to saved content. It retains toolbar
geometry and live tooltip updates; transient cell input does not maintain a
second dirty state. The save/undo/redo check also activates and asserts the
production large-document work budget.
Narrow layouts use the existing overflow menu. Host API contracts and browser
clicks are separate evidence; native dialogs and final installed-VSIX replacement
still require native acceptance.
The toolbar browser fixture also injects Save As failures/timeouts and native
history failures. It checks latest-draft retry, quiet incomplete results,
no automatic repeat writes/replays, actionable copy recovery for toolbar/keyboard,
and captures bilingual light/dark screenshots of the production notice UI.

The daily core runs `scripts/test-toolbar-viewport-stability.ts --shell-only`
(about 3 seconds locally). It reads the production preload templates and checks
the inline and full styles independently: offscreen focus, native reveal and
forced ancestor scrolling must leave the menu in place. Oversized controls must
also preserve the fixed 40px menu band and the document's separate lower band.
This keeps the fixed
window shell protected before the application is ready too.
`bun run test:toolbar-viewport` additionally samples every frame through Preview
footnote references/returns, delayed overflow, resizing, native editor wheels,
keyboard navigation, search, focus return, menus/settings and Live/Source/full
and side Preview transitions. Document fragment links and outline navigation
must also keep both the menu and its enclosing host iframe in place; the
simulated Workbench includes space above the Webview and outer overflow pressure.
Ordinary dark/English and windowed light/Chinese
narrow fixtures assert the production policy, actual window requests, the editor
work-budget path and unchanged text. The bounded pair belongs to the browser
and targeted viewport gates (about 19 seconds locally); it does not perform a
full-document traversal.

## Embedded Preview and appearance

For changes to Preview element reveal or its embedding boundary, also run
`./scripts/test-vscode-toolbar-viewport.ps1 -CodePath <Code.exe>` and the same
command with `-Large`. These bounded native checks use disposable profiles and
documents. They activate production footnote/fragment links through the DOM at
default and increased workbench zoom, verify actual destinations and unchanged
text, and sample both the app's menu band and the workbench-owned Webview
container every frame. The outer container must retain zero scroll and zero
iframe displacement; checking only the app's local geometry misses this failure.
The browser pair additionally compares document-only reveal against native
start/center/end/nearest alignment, scroll margins/padding and nested horizontal
and vertical scroll ranges. Its trusted pointer interactions complement the
native test's programmatic navigation; neither is a full release run.

`scripts/test-list-toolbar-browser.ts` checks all three toolbar list actions in Live
and Source with monospaced/proportional fonts: empty and nonempty caret placement,
indented markers, immediate task layout without overshoot, conversion, cancellation,
forward/backward multiline selection and one-click undo/redo. It runs in the list,
high-risk browser and release browser gates.

`scripts/test-ui-colors.ts` checks the ten base inputs, configuration ownership,
strict Protocol decoding and correlated saves. `scripts/test-ui-colors-production.ts`
uses the production Settings window and the same configuration owner to verify
preview/cancel, save failure/retry, reload, separate light/dark profiles, external
updates, delayed replies, high contrast and narrow layout. Opposite host/UI
appearances must use the bundled VS Code default base colors, remain independent
of the opposite host's UI colors, honor custom overrides, and show the actual
default source in Chinese/English hints, reset labels and search. Returning to
Auto must follow the active host again. Continuous swatch input
must coalesce derivation into one frame, retain the latest value and avoid feedback
writes to the native input. Apply and discard are also checked before that frame.
Both are regression and targeted appearance checks; ordinary UI edits must preserve
Source content. Document background edits change only its carrier, retaining
native Source ink and keeping the toolbar surface independent.
The production appearance test samples a single body caret three device pixels
wide in Live and Source across zoom changes, both stationary and after movement.
It checks theme inheritance, settings overrides, reload, light/dark profiles,
high contrast and per-color reset. It also checks that a caret color update
preserves editor state and viewport in ordinary and optimized documents.
`scripts/test-editor-background-theme.ts` additionally checks Live/Source/Default
Preview backgrounds, CSS-only Preview color updates without Markdown rendering,
and independent Preview presets retaining their paired backgrounds.

## Source highlighting and first paint

`scripts/test-source-syntax-first-paint.ts` checks idle Source preparation through
the production editor. An unchanged Live/Source roundtrip and reapplying the same
palette must paint syntax immediately; edits prepare only the latest revision.
It also checks preparation behind a hidden Preview cover and cancellation.
Its small/large document comparison protects ATX heading text, heading markers,
link labels and destinations against a theme with conflicting Setext rules.
The large fixture must retain the viewport renderer without whole-document
TextMate tokens. `scripts/test-source-theme-customizations.ts` additionally
checks scope specificity, independent punctuation rules and Source overrides
feeding the automatic reading colors. Both remain in regression and appearance gates.
The Shiki lifecycle contracts verify bounded shared caches, unchanged palette
reuse, real palette invalidation, stale-work cancellation and final disposal.
After changing packaged syntax resources, run `scripts/test-shiki-worker.ts`
after `build:webview`. It compares the shared-WASM and inlined engines separately
for foreground and classic Worker execution, preserving each path's complete
token representation. It also checks lazy loading, one binary load per engine,
disposal and foreground responsiveness. `scripts/test-background-shiki-production.ts`
covers unavailable-binary recovery, ordinary fences and 18,000-line cold/warm,
superseded and disposed requests. Package checks verify one unchanged upstream
WASM binary, all upstream WOFF2 fonts and their CSS references, and reject
embedded WASM copies or redundant font formats. Formula layout checks use the
packaged embedded stylesheet; DOCX/PDF browser checks use its file-based sibling.
Slow-worker coverage distinguishes accepted row progress from mere checkpoints:
new rows renew the existing inactivity watchdog, while silence, stale packets,
checkpoint-only work and out-of-order rows still retire the worker. Live may
publish its first immutable token prefix once before completion; requests without
an explicit line boundary still require complete tokens, and unfinished lines
keep their neutral pending palette. A held-completion contract prevents partial
tokens from entering the complete cache or causing a full Live rebuild per chunk.
Worker source and WASM fetches share the existing startup timeout rather than a
shorter independent asset deadline. The real HTTP/Worker contract includes slow
successful asset responses, while preserving unavailable-resource recovery and
the no-progress watchdog.
The giant-code Preview contract holds later Worker token packets after the first
colored reading band, navigates to a deep search result, then releases the packets.
The active match must survive token projection through the existing search owner;
waiting for complete syntax before searching does not cover this boundary.
The background-demotion unit check explicitly advances reading-pause timers and
idle callbacks, including fast polling turns. A fixed count of zero-delay timer
callbacks does not prove that a real 50ms pause expired on every operating system.
Background Source preparation pauses between batches during native reading and
retains completed work. Explicit Source transitions promote the same job, keep
the current surface covered until prepared, and reuse the cache on return.
These checks are small, deterministic regressions rather than long benchmarks.

`scripts/test-shiki-empty-line-recovery.ts` checks the shared Source, Live and
Preview token caches in light and dark themes. Raw HTML followed by a blank line
must recover Markdown headings, emphasis and inline code, regardless of language
loading order or a token batch boundary. It also checks CRLF offsets, quote/list
exits and open multiline strings/comments. It belongs to regression and appearance
gates; Source DOM recovery and installed Node export have separate checks.

## Input focus and native controls

`scripts/test-input-focus-return-production.ts` checks production Find, Replace
and Settings search in Live, Source and Preview. It uses separate browser
documents to exercise window focus ownership, backward/forward/collapsed ranges,
horizontal input scrolling, immediate typing and returning to the document on
close. New clicks, explicit Find and value changes must supersede old recovery.
Its table activation matrix covers ordinary and large documents, same/cross-table
text clicks, text and multi-cell drags, pointer cancellation/lost capture, repeated blur and
pending cell input. It replays a late native input/contenteditable focus and Host
hint during a trusted held pointer, sampling the old outline, visible selection,
cell identity and viewport before release as well as the final exact caret.
For cancellation and lost capture, the first gesture's paint guard ends at its
matching termination event. Blur/refocus during a held press retains that guard
until actual pointer release. Record the gap after termination and before an
explicit retry as a separate phase: the still-accepted old cell may paint there.
Require the matching end event, at least eight protected samples during the held
gesture and eight after the retry's trusted pointerdown; retain source, cell
identity and viewport checks in all phases.
Keyboard return to the original cell, native same-cell clicks, the first key and
Undo retain their separate ownership. `--only=table-activation` narrows this loop.
`--only=table-boundaries` isolates native same-cell and body-to-cell return,
outer/row borders and column resize. It covers ordinary and one MiB documents,
late focus both during a held press and two frames after release, outline and
geometry continuity, retained cells, first-key Undo and subsequent Tab/Shift+Tab.
`--only=inactive-scroll` starts from a real prose click, scrolls to a distant
table while unfocused, and clicks its text in ordinary and one MiB documents.
It separates actual Host window loss from internal frame blur/refocus during
and after release. Accepted outlines must remain continuous through internal
handoffs, disappear for genuine Host loss, and retain the exact native caret,
cell DOM and reading viewport. `hostWindowFocusChanged` never grants DOM focus.
Completed multi-cell ranges also reject a late contenteditable focus after release.
It belongs to the regression and targeted search gates. The smaller
`scripts/test-editor-focus-window-return.ts` also checks both blur event orders,
input invalidation, modal ownership and disposal. Unregistered chrome subtrees
must preserve either the document or a registered input across a complete
activation press, without adding location-specific handlers. Browser evidence does not
replace native Windows Alt+Tab or Workbench menu validation.

On Windows, registered chrome inputs consume their native Ctrl+A selection in
the existing focus owner. VS Code otherwise forwards the key and may echo a
second native selectAll after new text has arrived. The window-return contract
holds that Host reply until two characters are typed, then verifies complete
input/textarea values and no forwarded duplicate. Keep readonly/unregistered
inputs, composition and other shortcuts outside that ownership. Native validation
also records field identity, value/range and selection timing when diagnosing a
prefix overwrite; a final-value retry alone cannot distinguish this race.

## Tabs and Preview navigation

`scripts/test-preview-navigation-continuity.ts` exercises the production Webview
with real Preview rendering. Outline jumps, keyboard fragment links and return
to top must retain the new location when returning to either Live or Source,
without a body click. It also checks unchanged roundtrips and samples multiple
frames after the return. It belongs to the regression and targeted viewport gates.

`scripts/test-tab-switch-reading-position.ts` connects the real Host navigation
adapter to the production Webview in a separate browser document. It hides the
MEO frame, activates a native-editor fixture, delays its messages until return,
then replays document sync and focus. Live, Source, Preview, linked split and
independent split must retain both their visible content and its viewport offset
on every sampled frame, across two returns with different native selections.
It covers the first native selection arriving after startup, an initial native
selection and an unrelated native document. The first post-startup selection
must preserve the viewport even when no selection was sent during startup;
deduplication of an initial selection alone cannot prove that path.
`scripts/test-panel-session-tab-navigation.ts` separately drives actual Panel
Session activation, visibility and selection subscriptions. Both contracts and
the navigation lifecycle check belong to `test:reading-position`, which is
required by regression, targeted viewport and release gates. These browser and Host
contracts do not replace installed-VSIX Workbench validation.

`scripts/test-preview-preset-position.ts` samples the same content-relative reading
character on every frame throughout repeated built-in and custom preset comparisons
with different fonts, widths and spacing. It covers formulas, tables, lists and code
above the reading point, light/dark, full Preview, linked and independent Source side
Preview, token span flattening/merging in inline code, rapid switching, late responses
after trusted scrolling and the document start. The viewport controller regression
also checks that a preserved Preview glyph does not replay its layout correction as
a Source scroll, and that the next real gesture uses the accepted pair. The
existing cold-linked Preview regression keeps Source's destination authoritative
during window/resource commits, including distant jumps and reverse scrolling. The
`--large` variant uses a roughly 1MiB mixed document, real window requests
and distant navigation, and bounds mounted DOM through every preset. The ordinary
variant belongs to regression; both variants belong to targeted appearance/viewport and
the preview-preset acceptance pack. Pixel scroll offsets alone cannot pass this check.

The Source side Preview contract also pairs ordinary and windowed documents with
a compressed multiline HTML block. Trusted 7px Source wheels in both directions
sample every animation frame through gesture settlement, rejecting follower
rebound while preserving Source text, selection and horizontal position. It
asserts both the production windowing assessment and actual window requests;
coarse wheels alone can skip the faulty line boundaries.

`scripts/test-preview-shortcuts-production.ts` checks trusted keyboard input in
full and side Preview, including live binding changes, Save's emitted revision,
Find/Replace and mode switching from text and margins. Native selection, copy,
undo, scrolling, composition and iframe input controls must keep their scope.
It belongs to the regression and targeted history gates.

## Wiki, links and images

`scripts/test-wiki-paths.ts` uses POSIX and Windows URI fixtures on every host to
distinguish vault-root `/...`, document-relative paths, explicit `file:` URIs and
drive-qualified paths. It covers links and image resource maps, fragments,
Unicode/space/literal-percent names, and collisions with OS-root files. It runs
in the unit and Wiki gates. `scripts/test-wiki-resources.ts` retains real-filesystem
coverage; its native `fsPath` absolute-path assertion applies only to Windows
drive paths. POSIX filesystem locations use `file:` URIs instead of changing
the existing vault-root meaning of a leading slash.

`scripts/test-image-path-compatibility.ts` checks document-relative precedence,
Obsidian vault and owning-workspace fallback, encoded image names, explicit
relative paths, root traversal, unrelated workspaces and remote URI identity.
It exercises the production Preview-to-Host seam and the HTML/PDF/Word export
HTML builders for Markdown and HTML images. It runs in the image-storage and
unit gates; final PDF/DOCX generation is separate evidence.

`scripts/test-link-destinations.ts`, `scripts/test-link-cursor-production.ts`,
`scripts/test-preview-links.ts` and `scripts/test-document-links.ts` exercise the
shared link-destination rules through Live/Source, actual Preview rendering and
Host file navigation. Windows drive paths use file URIs before URL filtering;
check both separators, escaped filenames and fragments. Preview links must keep
their pointer, hover hint and click routing in every built-in preset. MEO Preview
and HTML/PDF exports explicitly allow local file links in every preset; executable
URL schemes remain filtered. The direct GitHub compatibility renderer retains its
strict defaults. Raw HTML destinations must normalize before early URL filtering.
Host contracts assert the final editor choice: resolved Markdown targets use MEO
in every view, including Wiki, extension fallback, mixed-case extensions, remote
URIs and fragments; other files retain their associations. Same-document fragments
reveal without reopening. Browser contracts click Markdown, reference, Wiki and
HTML links through production Live/Source and Preview paths, including ordinary
and Ctrl clicks where supported. Source HTML coverage includes relative hrefs,
multiline tags, unquoted attributes and entities, with code/comments and unsafe
schemes excluded. Browser message delivery and Host command routing are distinct
evidence; final installed-VSIX behavior still requires native acceptance.

`scripts/test-local-links-production.ts` covers angle-wrapped local paths with
Chinese and spaces in Live prose and tables, real Ctrl clicks, file-resource
invalidation and out-of-order responses through the full Webview bootstrap in
Chinese/light and English/dark. It runs in regression and browser/release gates.
`scripts/test-document-links.ts` also runs in regression and retains Host coverage for
creation/deletion, extension fallback, external file URIs, missing directory
ancestors, watcher disposal, asynchronous native registration races and Markdown
filenames that must not fall back to websites.
`test-protocol-stale-responses.ts` covers immediate invalidation of
obsolete missing hints; these focused checks take seconds rather than a long run.

`scripts/test-export-links.ts` and `scripts/test-export-links-browser.ts` run in
regression, targeted appearance and release gates. They cover all built-in presets and
a custom preset with the GitHub base, both path separators, encoded filenames,
local URI fragments, web/mail links, authored/raw HTML anchors, contents and
footnotes. Trusted HTML clicks must stay in the exported file despite its resource
`base`, including Unicode IDs and filenames containing spaces, percent and hash
characters. Final PDFs must contain the matching URI link annotations and internal
destinations; a PDF header alone is insufficient. The browser contract uses the
built extension runtime. It checks the PDF bookmark hierarchy and each destination
against the printed contents links, including nested and same-name chapters on
different pages, with a plain PDF as a negative control. Build the extension
once before running it. This does not prove how each desktop PDF viewer handles
opening a local file.

## Context menus and Live Preview

`scripts/test-preview-context-menu-production.ts` belongs to `test:browser` and
the rendered targeted plan. Trusted drags and right clicks cover full/side
Preview in ordinary and actually windowed documents. It checks host coordinates,
selection and viewport retention, inner cancellation, synthetic-event isolation,
refresh/reopen listener lifetime, host Copy routing and read-only Cut isolation.
It checks readonly menu context versus editable and readonly native controls. Native
acceptance requires Cut/Paste to be visibly disabled on reading content, enabled
in editable inputs, and these menu commands to stay out of the command palette.
The windowed case also copies a logical selection across unmounted blocks through
the existing owner.
Exercise both an already focused Preview iframe and a host bridge that returns
focus only to the outer body before invoking Copy. A handled reading menu may
restore its nested clipboard owner once, retaining selection and both viewports;
a new outer action or an inner-handled menu retires that claim. The windowed
logical-selection case also uses body focus. Inspect the installed host's bridge
when diagnosing focus: newer upstream source can have child-focus restoration
that the installed build does not. Production fixtures must model the real path.
`scripts/test-vscode-preview-shortcuts.ps1` separately checks the real workbench
menu, read-only command isolation and native input clipboard operations in a
disposable profile, restoring previous clipboard text.
It compares Preview shortcut labels, dimensions and typography with the real
Live/Source menus in both appearances, and checks native body/input Ctrl+C.
It also checks the Codex and Claude Code actions beside the clipboard items
when both extensions are enabled and the editor has a source selection. A saved
Source selection reaches Codex and a large unsaved Live selection reaches Claude
Code with the original file and range. The command doubles allow checking the
return to the MEO tab and the unchanged save state. A text tab opened for an
unsaved file stays open to preserve the draft.
When built-in Chat is enabled, the same native menu test checks that a large
Live selection creates a ranged file attachment in the Chat input and preserves
the unsaved document. On VS Code 1.105 and later, it observes editor activation
and tab changes throughout the handoff to catch any temporary switch away from
MEO. Older hosts use their original active-editor selection command.
Preview menu hints use platform defaults scoped to the readonly menu context;
they do not mirror arbitrary user remappings of the host clipboard commands.

`scripts/test-live-editing-preview-production.ts` belongs to `test:browser` and
the rendered targeted plan. It uses trusted native input with production Workers
and renderers, pairing ordinary/optimized documents, both Mermaid layouts, HTML,
and dollar/LaTeX/fenced formulas. It checks single-edit delivery and intermediate
preview updates during continuous typing; a final result after typing stops is
insufficient. Native IME preedit must retain the last result and resume after
commit. Timing is diagnostic, while the progress assertion guards against
starvation behind the full-document quiet window. Keep the existing Mermaid
continuity render-count, stale-result, lifecycle and compositor checks alongside it.
Its isolated quiet-deadline fixture uses production Live syntax admission and a
delayed rich-block reply, keeping two-stage startup readiness separate from the
input latency being tested.

`scripts/test-content-policy-parity.ts` is the focused shared-content regression
in `test:browser` and the rendered targeted plan. It pairs ordinary/optimized
documents and light/dark surfaces for quote/list exits, valid lazy continuations,
Setext versus loose-table precedence, Markdown/HTML typography, author-style
cascade and mode roundtrips. Inline-code checks combine strong/emphasis semantics
with a nondefault source font weight, comparing actual Markdown and HTML styles.
Set `MEO_TEST_SCREENSHOTS` to capture both appearances.
Parser-rule changes also run the existing affected input and background-structure
checks; CSS-only updates retain the same document and syntax ownership.

## Tooltip display timing

`scripts/test-linked-image-tooltips-production.ts` covers image links using direct
and reference destinations, formatted table labels and HTML in ordinary and
bounded-work Live editors. It checks hover destinations, modifier changes,
single navigation, reference edits/undo and unchanged source.
`scripts/test-link-cursor-production.ts` retains the outer destination when
activating a linked image's label in Source. `scripts/test-preview-links.ts` also
checks authored image and nested-label titles against the real Host renderer in
every built-in preset, retaining the destination and both author descriptions.
HTML image-link wrappers are checked for inherited native titles in both editor
work budgets. The production tooltip checks also cover initial, newly mounted
and updated titles, single-hint ownership and preserved iframe accessible names;
color-input guidance is exercised by `scripts/test-ui-colors-production.ts`.

`scripts/test-tooltip-display-latency.ts` observes actual Chromium compositor frames
while a synchronous renderer task spans the 200ms hover deadline. It checks both
themes, reduced motion, Preview iframe styles, pending dismissal and committed
state updates. It complements the production control checks in
`scripts/test-tooltips-production.ts` and runs in the targeted appearance and
release browser gates. A JavaScript timer or RAF alone cannot prove paint timing
while the renderer is busy.

`scripts/test-tooltip-pointer-position.ts` checks the shared component and delegated
binding in both languages and themes, including Preview iframe coordinates,
continuous movement, boundary fitting, scroll dismissal, keyboard fallback and
menu avoidance. It also verifies clipped outline and completion text outside the
list on the right/left, row alignment, explicit direction precedence and fallback
when neither side fits. It runs in the targeted appearance and release browser gates.
The production tooltip check also reveals a clipped heading beside the real outline.
Production split-view alignment and floating table header checks verify ordinary
button-anchored alignment hints and pointer-positioned table hints respectively.
`scripts/test-source-position-marker.ts` retains the existing editing-position
marker coverage and checks the fixed divider pair while synchronized scrolling is off:
a shared 26×48px capsule with shortened arrows and touching circular hit targets,
stable centering independent of caret and hover,
semantic viewport alignment in both directions, unchanged origin viewport, Source
selection/text/focus and horizontal position, independent subsequent scrolling,
repeated activation, document boundaries, keyboard activation and anchored hints.
Stale Preview content disables alignment until the current render is ready;
automatic sync resumes from the last explicit origin. Automatic sync and full
Preview hide the pair. The previous moving locator and hover-block overlay are absent.
The same script pairs ordinary and production-windowed Source previews for
position-overlay continuity: list typing retains the mounted overlay in every
sampled input/compositor frame; held render responses, selection changes and
source-line shifts retain the accepted reading revision until the new mapping
commits. An initially offscreen image with known dimensions pairs both paths;
every input frame compares the highlight with its actual target, catching an
upstream placeholder reset even when the text's reading position stays stable.
Keep that unloaded image beyond the idle preparation band at both the initial
viewport and restored editing position; offscreen alone does not imply unloaded.
Unmapped gaps, hidden comments, removed text and unloaded window bands
hide the overlay, while mapped empty code lines and new cursor destinations
remain valid. Both paths keep one overlay and full Preview hides it.
The explicit-attention typing check follows an unchanged visible paragraph on every
input frame, retaining the 2px limit while allowing scroll-offset compensation for
new content above it. Composite list-layout checks measure painted text rows rather
than empty caret-hit widgets, retaining their 1px columns and complete font/container matrix.
Its `--precision-only` slice pairs actual ordinary/windowed rendering for tight
nested lists, multiline prose, code rows (including blank rows and fences),
footnote paragraphs/lists/code/tables/math, visible HTML tails, disclosure
boundaries and horizontal rules. It first renders full Preview, then changes to
the side layout while retaining literal code DOM; the retained rows must accept
their new source identities. Table delimiters and hidden comments have no
independent target. Light/dark pixel comparisons require the code reading row
itself to change when the overlay is toggled; a visible marker node alone cannot
prove that an opaque block background has not covered it. Set
`MEO_TEST_SCREENSHOTS` to an existing output directory for focused visual captures.
Fence delimiters locate separate top/bottom bands, including empty blocks,
tilde fences and quoted fences nested in lists. Rendering checks distinguish
unclosed fences, indented code and the first/last bands of giant code blocks.
Its `--navigation-only` slice drives actual caret and Shift-selection keys in
ordinary/windowed Source, including cold document-end/Home navigation. Offscreen
Preview targets become visible, already visible targets retain their position,
and typing, undo, programmatic selection and disabled synchronization retain
their independent behavior. The full marker command includes both slices.
Late presentation growth above an explicitly located row retains that row's
visible text through the existing viewport transaction. Source attention supplies
the preferred row; content edits and a later Preview gesture keep their own
reading policies, covered by `test-viewport-controller.ts`.
`scripts/test-viewport-controller.ts` also checks one-shot semantic mapping with
unequal content heights, fresh geometry, origin ownership, selection preservation
and no background work or continuous projection while sync remains off.

`scripts/test-tooltip-hover-sequence.ts` checks the 500ms continuation window
with native button and Preview frame crossings in both themes, including hover
fade-in controls and persistently hidden controls. It verifies that only shown
pointer hints start or renew the window, and covers expiry, empty
targets, clicks, explicit dismissal, blur, removal, owner disposal, keyboard focus
and stateful updates. It runs in the targeted appearance and release browser
gates alongside the compositor timing and production control checks.

## Math source highlighting

`bun run test:latex-delimiters` covers the default-off LaTeX syntax preference,
literal escapes, shared scanning, protected contexts, completion, source color
isolation, MathML export, fixed GitHub preset syntax and windowed Preview. The settings production fixture
uses `--latex-only` to verify the actual menu switch, bilingual light/dark UI,
live updates in ordinary and worker-backed documents, table refreshes, mode
round trips and unchanged document/selection. Screenshots are saved under
`.local/latex-delimiters/`. Build the Webview first so the fixture uses the current
production worker bundles. These checks belong to the scanner and browser suites.

`bun scripts/test-math-syntax-production.ts` checks math syntax through the production
Source and Live editor in both themes: inline and display delimiters, all four math
fence aliases, quoted/list containers, unfinished formulas, escaped/currency/code
boundaries, comments, lazy language loads, multiline token batches, independent
Source customizations and typing/undo/redo. It saves real-theme screenshots under
`.local/test-artifacts/math-syntax/`. This contract belongs to the regression, targeted
appearance and release browser gates. Source first-paint coverage also includes
inline math so preparation and mode roundtrips retain its syntax colors.
Currency checks compare every numeric run with the prose foreground, including
Chinese text and a later escaped dollar on the same line. Closed numeric formulas
and explicit unfinished math must retain their highlighting.
Unclosed `$$` source stops at headings, code fences and quote/list container exits
in both Source and Live, with or without blank separators. Recovery preserves
native Markdown colors, typing/history, empty lines and long formulas; math code
fences retain their normal Markdown extent. Completion cannot reuse a TeX closer
past the recovered boundary. The contract also captures the unfinished-block result.

## Math autocomplete

`bun run test:math-completion` checks formula command contexts, replacement and
template compatibility with the installed KaTeX, then exercises the production
Live/Source editor. It covers incomplete delimiters and all four math fence
aliases, nested tab stops, existing arguments and environment closers, literal
and comment exclusions, IME composition, undo/redo, mode changes, read-only
state, disabled preferences, bilingual light/dark menus and a narrow viewport.
The deterministic contract and browser contract run in the regression gate and
release suites; the browser contract also belongs to the targeted history pack.
Settings persistence and the shared menu placement are covered by the existing
editing-preferences and settings-window contracts.

The browser contract also checks every catalog entry in both UI languages and
light/dark themes: fixed insertion templates, valid KaTeX examples, equal row
heights and preview containment. Existing arguments/closers do not change the
menu template. `bun scripts/test-math-completion-production.ts --capture-catalog`
saves actual production menu row screenshots for the full catalog, plus a
manifest, under `.local/test-artifacts/math-completion/catalog/`.

## HTML comment input

`scripts/test-html-comment-input-production.ts` runs in the regression, targeted history
and browser release gates. It uses the production editor to check comment commands,
slash completion, selection/caret continuity, configurable pairing, template exit,
undo/redo and native table cells. It also checks shell, C# and Power Query comment
rules, plus full-width and shifted-layout slash gestures in table cells with
default, cleared, reassigned and previously recorded Shift bindings; editor fallback
bindings must not bypass those preferences. IME preedit is never rewritten;
operating-system IME candidate handling still needs native verification.

## Window return focus and caret

Internal Workbench/Webview handoff fixtures must deliver the Host's post-init
`hostWindowFocusChanged` state, as `panelSession` does in production. An internal
frame handoff keeps the native Host focused; a real window departure sends false.
Establish that state before sampling activation boundaries, retain the original
pointer/paint assertions, and keep the inactive-Host outline negative control.
Keep deliberate unknown-window/late-Host activation cases separate. Omitting the
state from an internal-handoff case exercises that different paint guard and can
make an unchanged outline test depend on its first visible frame's timing.

`scripts/test-toolbar-input-viewport.ts` runs in the regression and release gates.
It checks input immediately after activation without waiting for focus, a trusted
click delivered in a later frame, late Host notifications, Alt release, composition,
passive controls, and nested table/rendered-block editors. Unknown activation may
briefly guard caret painting; input must remain ready and a click or input must
end that guard early. Duplicate return notifications must not extend it.

The Workbench-menu cases use nested Webview frames: a late Host notification
must leave the outside menu focused, and an actual return into the content frame
must retain the insertion position and first input. Activity-only WindowState
changes are covered by `scripts/test-panel-session-window-focus.ts`; they must
not be treated as window activation. A shell-only return is not a content-focus
signal. Native menu behavior still requires separate Windows verification.
Closing a Workbench menu with Escape can leave focus outside a Webview; this
known host behavior is not a failed editor return. Keep menu dismissal separate
from an actual return into the content frame, whose insertion position and first
input remain required. Do not add automatic refocusing that steals menu focus.

The Live and Source painting cases capture the browser's actual caret pixels,
using a distinct caret color and a visible-caret positive control. Disable blink on
the existing caret so a slow PNG cannot hide a regression in its off phase. Control
only newly scheduled application timeouts with a test clock advancing 0→34→68ms;
the 50ms activation grace must be canceled by the trusted click. Native rAF,
performance.now, selection, input and the compositor keep running. Real animation
frames settle each stage before its terminal screenshot; PNG transport consumes no
logical timeout budget. This proves logical timeout behavior, real rAF ordering and
actual painted pixels together, without claiming a 34ms wall-clock paint deadline.
A tiny marker outside both caret regions identifies each PNG's action epoch,
including late transported frames. Inspect every received frame: all focus/click
epochs must have no old caret, and every terminal click frame must have the new
caret. Missing baseline or terminal frames fail. The timeout lifecycle matrix covers
ordering, cancellation, native-handle delegation, renewal, errors and exact restore.
Stop/acknowledge the stream, restore timers and detach on success or failure, keeping
the primary error if cleanup also fails. Frame observations also cover the unfrozen
browser event path. These checks do not simulate Windows Alt+Tab or prove native
activation event delivery; foreground acceptance remains a separate check.

The same test observes the content-window keyboard forwarding boundary for the
Windows bare-left-Alt policy. Live/Source prose, table cell selections and code,
HTML, Mermaid and math inputs must keep focus and selection and accept immediate
input. Repeated Alt, window handoff, lost keyup, Alt+Shift+M, Host combinations,
AltGr/composition and read-only/outside controls are checked. These are browser
contracts with an explicit Windows platform fixture; real Windows menu, Alt+Tab
and input-method switching remain separate native acceptance checks.

## Settings, typing assistance and shortcuts

`bun scripts/test-settings-window-production.ts --keycaps-only` checks candidate
and settings key labels through the full Webview. It belongs to the default
settings release invocation and the appearance targeted plan. Chinese/English
light/dark cases include VS Code's injected KBD styles with a dark host for both
editor appearances. They preserve the same geometry, original fills and host
inset, recolor the existing dark candidate frame, retain light/tooltip styling,
and exercise real opening, dismissal and focus return. Custom black, middle-gray,
blue and pale UI surfaces retain readable text without changing document KBD;
high contrast retains native keybinding borders. Screenshots are saved under
`.local/test-artifacts/ui-keycaps/`.

`bun scripts/test-kbd-appearance.ts` is the focused document KBD appearance
contract. It checks Chinese/Latin text across three fonts and three sizes, plain
prose, quotes, lists, tables and nested HTML. Transparent fills, 1px/2px borders,
line heights and baselines remain unchanged; dark frames retain modest contrast.
Default Preview/export consume the captured document key border color. Their
screenshots are saved under `.local/test-artifacts/document-keycaps/`; the full
Webview keycap contract above also captures actual Live document labels.

`bun scripts/test-settings-window-production.ts --suggestions-only` runs the
shared guidance and settings-entry cases from the owning production settings
suite (also included in its default release invocation and rendered/viewport
targeted plans). It checks seven menu kinds plus HTML tag/attribute/value states,
both modes, Chinese/light and English/dark, actual above/below placement, complete
single-line guidance and fixed minimum widths. Trusted clicks must reveal the
correct existing setting without changing its value or document selection;
the row emphasis expires without changing text typography and closing restores
document focus. Captured production menus and setting rows are saved under
`.local/test-artifacts/suggestion-guidance/`.

`scripts/test-input-suggestion-position-production.ts` covers the shared candidate
positioning owner in `test:browser` and the rendered/viewport targeted plans.
It reproduces natural lazy-list indentation in ordinary and actually optimized
Live editors, sampling glyph/menu coordinates through the deferred update before
any candidate navigation. All seven candidate kinds also retain their query-start
anchor while filtering and selecting, follow effect-only horizontal presentation
changes without text/selection changes, and stay dismissed after Esc. Live/Source,
light/dark and above/below placement are paired; `MEO_TEST_SCREENSHOTS` optionally
saves the natural-list appearances for visual inspection.

The regression and release gates include `test-editing-preferences.ts`,
`test-editor-services.ts`, `test-link-candidates.ts`, `test-input-assistance-production.ts`,
`test-editing-features-production.ts`, `test-link-candidates-production.ts`, `test-slash-commands-production.ts` and
`test-settings-window-production.ts`.
The table/history packs exercise the new editing paths; the appearance pack
includes the actual settings and toolbar menus. Browser tests use the production
editor and full Webview bootstrap. They assert resulting documents, undo results,
actual remapped gestures, persisted projections, focus and DOM disposal.
`test-settings-window-production.ts --extras-only` checks the unpublished Extras
panel stays out of the six public tabs regardless of installed/feature states.
Search counts, keyboard navigation and reopen stay consistent, with no Extras
panel request. The check pairs ordinary/large documents and bilingual light/dark
narrow layouts, retaining exact document text.
Image-location mode checks wait for a visible, stable radio after viewport or
path-feedback layout changes, then require trusted press, release and click on
the same current input plus its immediate checked state. The existing desktop
and narrow detail-layout checks retain their original bounds; a short alternating
layout sequence exercises delivery while configuration feedback is pending.
Link candidate checks cover owning-workspace and remote root paths, directory chaining,
segment/fragment/title preservation, vault-scoped fuzzy/multiword ranking before the
limit, background aliases/titles and invalidation, shortest unambiguous Wiki targets,
native table alias escaping, slash ownership even when suggestions are disabled, and
selected clipped text without pointer hover. Path menus use one line and do not repeat
the path; default-size width is 288px in Chinese and 304px in English, larger
fonts stop at 300px/304px respectively, selection and
directory chaining retain width, and narrow viewports constrain the menu. Wiki
document results retain the wider two-line layout at 320px for the default size.
Candidate widths are fixed by family and UI language, with font scaling and viewport
constraints. Each menu family uses a uniform row structure: HTML omits type labels,
all headings show anchors, and all slash commands retain descriptions. Math catalog checks
assert that complete templates fit beside the rendered example. Focused visual smoke
covers every family in Chinese/English, light/dark, large fonts and narrow windows.
Browser checks include Source/Live,
Chinese/light and English/dark, all candidate families, narrow menus, focus,
Escape followed by metadata refresh and owner disposal. Quoted-directory IME checks
retain literal directory prefixes and raw preedit spans while filtering separators
only in the current segment. Pointer-return checks resume an existing directory in
Source/Live and native table editing after dismissal and external focus.
Existing tooltip checks retain
the ordinary hover delay and continuous-hover handoff contracts.
Window-return checks in `scripts/test-input-focus-return-production.ts` cover
offscreen native table cells and Live/Source document carets above and below the
reading viewport. They sample every animation frame through window activation,
late native element focus and duplicate Host recovery, preserving collapsed and
backward selections. New wheel gestures, document clicks and the first typed
character supersede the activation guard; typing still reveals the caret.
These browser checks model native activation ordering; an actual desktop click
outside and back into VS Code remains a separate native acceptance boundary.
The contract belongs to the regression, search and release suites.

Settings-return checks cover the close button, backdrop and Escape in Live/Source,
scrolled documents, native table cells, and Mermaid/math Source/Split editors.
They require preserved caret/selection direction and the first typed character
to reach the original document without another click. Segmented controls keep
constant pill dimensions and radius during motion, respect reduced motion, and
automatic font sizing disables the whole stepper. Toolbar checks cover localized
HTML-comment labels and consistent indicator insets.
Animation checks explicitly emulate both motion preferences so desktop accessibility
settings cannot disable the ordinary-motion branch of the fixture.
Table delete-confirmation checks wait for actual rendered width progress before
asserting expansion. A fixed JavaScript delay does not establish that Chromium's
animation timeline advanced; keep the bounded progress wait and the behavioral
assertion, together with timeout cancellation, paging, deletion and history checks.
Popup scroll-following checks use a real wheel gesture and verify its actual scroll
distance before comparing menu coordinates; direct scroll assignment is not user input.
`test-live-command-presentation.ts` exercises the shipped Webview and Markdown Worker
for all table commands and prose/table color popups in small and large documents.
It observes held pointers and compositor frames, retains unrelated DOM and formatting,
and checks cell focus returns and long-table deletion's visible document caret.
The long-table setup uses an assigned starting viewport; the toolbar actions are
native pointer input, and delayed settlement is observed through 80 frames.
Its `--local-units` slice adds heading-preservation and viewport checks for task
toggles, lists, quotes and heading commands, rapid toggles with undo/redo, and
continuous row/column operations. Each table column structure must retain its
accepted widths from the first observed frame, with source/DOM row parity.
`--action=checkbox` narrows that slice to task interaction, including an offscreen
old caret, same-body editing offsets, keyboard control focus, native `beforeinput`
history and 180 task descendants. Control actions and their history retain the
checkbox and semantic body position; explicit prefix editing still reveals source.
`--action=task-backspace` selects rich task deletion, line-start/end Enter, indentation,
outdent and their history, including empty-task exit. Fixtures assert the production
work-budget assessment and pair ordinary with over-8,000-line documents. Every frame
checks viewport and accepted heading identity. Pixel witnesses use a consistent
compositing layer to exclude LCD/grayscale rasterization switches, retaining the
existing pixel threshold and independent DOM/geometry checks.
`test-live-composite-lists.ts --tasks-only` checks the two task states, uppercase
`[X]`, literal `[~]` / `[-]` text, table-cell lists, native clicks, undo/redo and
Source/Live roundtrips in light/dark ordinary and optimized documents. It asserts
both the production size assessment and the active derived-work budget. Set
`MEO_TEST_SCREENSHOTS` to capture the reading surfaces. The full list/browser
suites retain this slice through the script's default invocation.
Task editing also covers multiple-space/tab separators, nested tasks, body-input
frames, selections and marker-edit recovery. Only an explicitly edited prefix
reveals its source; moving back to the body restores the control. Toggles must
replace only the status character, preserving every prefix byte and undo history.
The same slice compares actual literal-marker colors in prose, quotes, bold and
headings while preserving valid link colors and Source's native palette across
mode changes. `test-document-fragment-link.ts` also checks a reference target
published after an earlier partial syntax tree for the same document.
`test-complex-input-presentation.ts --only=tokens` uses the actual Markdown Worker
to type consecutive characters in Markdown/TypeScript fences in small and large
documents. Each key must inherit the preceding accepted token's color and weight,
including keys whose old/new language states both contain a pending parse.
`test-complex-input-presentation.ts --only=mermaid` edits a heading above an
unchanged chart in ordinary and one MiB documents with the shipped Worker and
Mermaid runtime. It checks every delivered compositor frame, retained SVG/shell
identity, no render activity, rebased fence/line metadata and the edit action
after insertions, deletions and line-number changes.
These slices complement the unchanged-content and work-budget contracts; they do
not replace the full owning suites or prove native VS Code performance.
`test-list-layout-interaction.ts` also drags text forward/backward across nested,
ordered and task lists in ordinary and large documents. Markers must remain
visible at stable positions, while precise marker edits still reveal source.
`test-fenced-block-enter-stability.ts` checks literal newline indentation against
native Markdown examples across Source/Live and both sizes, including HTML,
Mermaid, math, quoted containers and undo; inner language brackets must not add
an indentation level or a second newline. Cold quoted math also retains its
payload indentation before complete syntax is available, using the existing
bounded command-local input context; preceding prose and code-literal negatives
remain in the same Source/Live and ordinary/large matrix.
`test-complex-input-presentation.ts --only=literal-enter` repeats quoted-code
Enter against the real Worker in both modes and sizes, then replaces the document
to verify that a prior literal continuation cannot leak into unrelated prose.
It also leaves the closing fence and exits empty quotes, ensuring that the
continuation is retained only when the next caret still belongs to literal code.
The local-unit slice also formats rich prose after an earlier table, exercising
the deferred fallback. `test-live-scan-budget.ts` compares actual CodeMirror height
points before/after its filtering with 20,000 marks: unchanged blocks must remain
visible to height comparison, and only a widget covering edited source may retire.
The `--cell-preview` slice retains an unrelated cell control while another cell
types and commits. `--color-only` isolates the existing color-popup pointer/focus
matrix. Source movement rebases retained action coordinates; changed cell content,
diagnostics and footnote numbering refresh dependent previews. The cell slice also
edits an earlier header and applies a color afterward, checking that retained
controls still address the current source and leave unrelated text intact.
`test-live-decoration-history.ts` holds a nested newline's outer parse to a
prefix and slows that bounded scenario through CDP. Quiet-time refresh must wait
for its existing local proof: both full Live rebuilds and distant block discovery
remain zero, and the final geometry/footnotes match an independent complete parse.
`test-table-provenance-history.ts` checks inverse effect coordinates against
the restored document with the real input extenders, including combined pending
cell edits, row insertion/deletion and repeated undo/redo.
Sticky-header occlusion fixtures wait for an edited tall row to shrink before using
its bounds to position the row behind the header.
Column-width fixtures settle the current presentation before a trusted wheel
gesture, then verify the main header is above the viewport and Sticky is visible.
Use the same setup after font/mode restoration and in rich tables; preserve native
cell focus where the scenario requires it. Sticky column resizing must retain the
reading position after pointer release, without revealing the document caret.
The selection-toolbar switch is checked through real Source/Live drag selections,
native cell selections, immediate updates, failed writes, stale snapshots and
reopened documents, while formatting shortcuts remain usable.
Symbol surrounding uses an explicit native Markdown fixture, independent of
the production pair map. It covers all 11 native pairs plus Chinese extensions,
repeated markers, forward/reverse/multiline/code-context selections, all-or-none
multiple selections, quote/ASCII-whitespace/escape-prefix exceptions, cell-save
projection and undo/redo. Surrounding-only markers are separately checked against
empty-cursor auto-close, overtype and paired Backspace.
Slash commands cover Source, Live and native cells: direct/no-space triggers,
English aliases, context exclusions, every command template, field traversal,
IME filtering without consuming candidate keys, cancellation and committed Chinese,
settings updates, disposal and undo/redo. Visible-frame checks keep the popup open
through filtering and native-cell automatic commits; pointer-held candidates retain
their identity, and mouse-selected formats and template fields remain editable.
The table checks cover all 1–10 row/column combinations, larger explicit sizes,
shared total-cell capacity boundaries (including the header), default dimensions,
invalid parameters, preserved selections, paragraph boundaries and list/quote nesting.
The full Webview checks verify actual shortcut priority and Chinese/English,
light/dark popup surfaces, localized descriptions and inherited editor fonts.
Slash positioning checks cover document scrolling, stable slash anchors, above/below
flips, whole-row viewport limits (including fractional font heights), first/last
command visibility through viewport shrinking, stable keyboard-selection DOM and
minimal list scrolling, preserved internal scroll during repositioning, list-only
scrolling, dismissal without reopening,
native table clipping and textarea scrolling. Pinyin separators are exercised in
Source, Live and native-cell preedit, including complete raw-query replacement.
CDP composition validates preedit/commit boundaries without proving a specific
Windows IME. Clipboard events and the mocked VS Code clipboard validate payloads
and ownership, without proving native Excel/OS permission or installed-VSIX behavior.
