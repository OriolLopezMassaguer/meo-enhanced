import { Tree } from '@lezer/common';

/** Shallow-copy a verified outer layout. Lezer trees are immutable, but
 * caches key text by Tree identity. Give every occurrence its own node
 * while retaining the relative positions and immutable per-node props.
 * Callers replace any child Trees, sharing only packed TreeBuffers. */
export function copyMarkdownLayout(template: Tree, children = template.children): Tree {
  const copy = Object.assign(Object.create(Tree.prototype) as Tree, template);
  if (children !== template.children) Object.assign(copy, { children });
  return copy;
}
