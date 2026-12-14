import { Tree } from '@lezer/common';

/** Shallow-copy a verified outer layout. Lezer trees are immutable, but
 * caches key text by Tree identity. Give every occurrence its own node
 * while retaining the relative positions and immutable per-node props.
 * Callers replace any child Trees, sharing only packed TreeBuffers. */
export function copyMarkdownLayout(template: Tree, children = template.children): Tree {
  const copy = new Tree(template.type, children, template.positions, template.length);
  // The bundled Lezer stores immutable node properties in one own field.
  // Keep the constructor's normal object shape on both sides of the wire.
  if ('props' in template && 'props' in copy) {
    copy.props = template.props;
    return copy;
  }
  return new Tree(template.type, children, template.positions, template.length, template.propValues);
}
