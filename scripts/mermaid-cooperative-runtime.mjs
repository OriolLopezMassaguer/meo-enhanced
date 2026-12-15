import { readFileSync } from 'node:fs';

/** Patch the pinned upstream DOM renderer at its existing async boundaries.
 * Checked replacements fail the build if an upgrade changes those boundaries. */
function cooperativeMermaidRenderer(source, taskModule) {
  const replace = (before, after) => {
    if (source.split(before).length !== 2) throw new Error('Mermaid cooperative render boundary changed');
    source = source.replace(before, after);
  };
  replace('  await Promise.all(\n    data4Layout.nodes.map(async (node) => {',
    '  await forEachMermaidRenderItem(data4Layout.nodes, async (node) => {');
  replace('    })\n  );\n  for (const edge of edgesToProcess) {',
    '    });\n  for (const edge of edgesToProcess) {\n    await checkpointMermaidRender();');
  replace('    const measure = false ?', '    await yieldMermaidRenderTask();\n    const measure = false ?');
  replace('    const coreResult = false ?', '    await yieldMermaidRenderTask();\n    const coreResult = false ?');
  replace('    const paintContext = {', '    await yieldMermaidRenderTask();\n    const paintContext = {');
  replace('    await paintLayoutNode(groups, node, context, options);',
    '    await checkpointMermaidRender();\n    await paintLayoutNode(groups, node, context, options);');
  replace('    await paintLayoutEdge(groups, edge, nodeById, data4Layout, options, context);',
    '    await checkpointMermaidRender();\n    await paintLayoutEdge(groups, edge, nodeById, data4Layout, options, context);');
  return `import { forEachMermaidRenderItem, checkpointMermaidRender, yieldMermaidRenderTask } from ${JSON.stringify(taskModule)};\n${source}`;
}

export function cooperativeMermaidPlugin(taskModule, elkModule) {
  let patchedRenderer = false, patchedLayoutLoader = false, patchedConfig = false;
  return {
    plugin: { name: 'mermaid-cooperative-dom', setup(builder) {
      builder.onLoad({ filter: /mermaid[\\/]dist[\\/]chunks[\\/].*\.mjs$/ }, args => {
        const source = readFileSync(args.path, 'utf8');
        const readConfig = 'var getConfig = /* @__PURE__ */ __name(() => {\n  return assignWithDepth_default({}, currentConfig);';
        if (source.includes(readConfig)) {
          if (patchedConfig || source.split(readConfig).length !== 2 || !source.includes('  currentConfig = cfg;')
            || !source.includes('((dst, src, { depth = 2 } = {}) => {')) throw new Error('Mermaid configuration copy boundary changed');
          patchedConfig = true;
          return { loader: 'js', contents:
            `import { createMermaidConfigReader } from ${JSON.stringify(taskModule)};\n` +
            source.replace(readConfig, 'var copyConfig = createMermaidConfigReader(assignWithDepth_default);\n' +
              'var getConfig = /* @__PURE__ */ __name(() => {\n  return copyConfig(currentConfig);') };
        }
        if (source.includes('function createCommonLayoutRenderer(')) {
          if (patchedRenderer) throw new Error('Multiple Mermaid common DOM renderers');
          patchedRenderer = true;
          return { contents: cooperativeMermaidRenderer(source, taskModule), loader: 'js' };
        }
        const layoutLoad = '  const layoutRenderer = await layoutDefinition.loader();';
        if (!source.includes(layoutLoad)) return;
        if (patchedLayoutLoader || source.split(layoutLoad).length !== 2) throw new Error('Multiple Mermaid layout load boundaries');
        patchedLayoutLoader = true;
        return { loader: 'js', contents:
          `import { prepareMermaidElkLayoutWorker } from ${JSON.stringify(elkModule)};\n` +
          source.replace(layoutLoad, `  if (layoutDefinition.algorithm?.startsWith("elk.")) prepareMermaidElkLayoutWorker();\n${layoutLoad}`) };
      });
    } },
    verify() {
      if (!patchedConfig) throw new Error('Mermaid configuration copy boundary was not found');
      if (!patchedRenderer || !patchedLayoutLoader) throw new Error('Mermaid cooperative render or layout load boundary was not found');
    }
  };
}
