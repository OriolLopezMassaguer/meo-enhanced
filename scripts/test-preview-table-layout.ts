import assert from 'node:assert/strict';
import { planPreviewTableWidths } from '../webview/src/helpers/previewTableLayout';

const contentAware = planPreviewTableWidths([110, 760, 150], 720);
assert.equal(Math.round(contentAware.widths.reduce((sum, width) => sum + width, 0)), 720);
assert.ok(contentAware.widths.every((width) => width >= 90));
assert.ok(contentAware.widths[1] > contentAware.widths[0] * 2, JSON.stringify(contentAware));
assert.ok(contentAware.widths[1] > contentAware.widths[2] * 2, JSON.stringify(contentAware));
assert.equal(contentAware.overflows, false);

const tightlyFitted = planPreviewTableWidths([110, 760, 150], 220);
assert.equal(Math.round(tightlyFitted.widths.reduce((sum, width) => sum + width, 0)), 220);
assert.ok(tightlyFitted.widths.every((width) => width > 0));
assert.ok(tightlyFitted.widths[1] > tightlyFitted.widths[0], JSON.stringify(tightlyFitted));
assert.ok(tightlyFitted.widths[1] > tightlyFitted.widths[2], JSON.stringify(tightlyFitted));
assert.equal(tightlyFitted.totalWidth, 220);
assert.equal(tightlyFitted.overflows, false);

const spareSpace = planPreviewTableWidths([100, 100], 500);
assert.equal(Math.round(spareSpace.widths.reduce((sum, width) => sum + width, 0)), 500);
assert.deepEqual(spareSpace.widths.map(Math.round), [250, 250]);

const compactColumns = planPreviewTableWidths([40, 65, 900], 600);
assert.deepEqual(compactColumns.widths.map(Math.round), [40, 65, 495],
  'short columns should fit their contents while a wrapping description uses the remaining space');
const longDescription = planPreviewTableWidths([110, 760, 150], 720);
assert.deepEqual(longDescription.widths.map(Math.round), [110, 460, 150],
  'space above the long-content demand cap should go to content that still wraps');
const narrowCompact = planPreviewTableWidths([40, 760, 150], 180);
assert.equal(Math.round(narrowCompact.widths[0]), 40,
  'a short column that fits an equal share should remain unwrapped in a narrow table');
assert.equal(Math.round(narrowCompact.totalWidth), 180);
assert.equal(narrowCompact.overflows, false);

const narrowDense = planPreviewTableWidths([...Array(11).fill(110), 900], 486);
assert.ok(narrowDense.widths[11] >= 80 && narrowDense.widths.slice(0, 11).every(width => width >= 30),
  `the shared space in a dense table must preserve content differences: ${JSON.stringify(narrowDense.widths)}`);

const dateAndDescription = planPreviewTableWidths([40, 85, 53, 1500], 240);
assert.ok(dateAndDescription.widths[3] >= 90,
  `fitting a short date must leave a usable width for wrapping text: ${JSON.stringify(dateAndDescription.widths)}`);

const unusuallyLongValue = planPreviewTableWidths([40, 2000, 500], 460, 90, [40, 60, 500]);
assert.ok(unusuallyLongValue.widths[0] >= 39 && unusuallyLongValue.widths[1] >= 90 && unusuallyLongValue.widths[2] >= 275,
  `a lone wide cell needs room to wrap without dominating ordinary content: ${JSON.stringify(unusuallyLongValue.widths)}`);
const roomForLongValue = planPreviewTableWidths([40, 2000, 500], 800, 90, [40, 60, 500]);
assert.deepEqual(roomForLongValue.widths.map(Math.round), [40, 260, 500],
  'once typical content fits, give useful space to the exceptionally wide cell');

for (const { preferred, typical } of [
  { preferred: [40, 150, 900] },
  { preferred: [85, 120, 800, 65] },
  { preferred: [...Array(11).fill(110), 900] },
  { preferred: [40, 2000, 500], typical: [40, 60, 500] },
  { preferred: Array(24).fill(80) },
  { preferred: [30, 30] }
]) {
  let previous = planPreviewTableWidths(preferred, 0, 90, typical).widths;
  for (let available = 1; available <= 1_200; available += 1) {
    const { widths } = planPreviewTableWidths(preferred, available, 90, typical);
    assert.ok(Math.abs(widths.reduce((sum, width) => sum + width, 0) - available) < 1e-6);
    assert.ok(widths.every((width, column) => width >= previous[column] - 1e-6 && width > 0),
      `A wider container must not shrink a column: ${JSON.stringify({ preferred, available, previous, widths })}`);
    previous = widths;
  }
}

console.log('Preview table width planning checks passed');
