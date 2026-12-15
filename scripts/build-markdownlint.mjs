import path from 'node:path';

// Resolve the ESM entry to avoid bundling jsonc-parser's runtime UMD requires.
const result = await Bun.build({
  entrypoints: ['src/host/markdownlintWorker.mjs'],
  target: 'node', format: 'cjs', minify: true, outdir: 'dist',
  plugins: [{
    name: 'jsonc-esm',
    setup(build) {
      build.onResolve({ filter: /^jsonc-parser$/ }, () => ({
        path: path.resolve('node_modules/jsonc-parser/lib/esm/main.js')
      }));
    }
  }]
});
if (!result.success) throw new AggregateError(result.logs, 'Could not build markdownlint worker');
