/** In-document jumps are independent from undo and ordinary viewport movement.
 * Store only offsets, never document snapshots or DOM references. */
export type NavigationAction = 'navigateBack' | 'navigateForward' | 'lastEdit';
export class DocumentNavigation {
  private back: number[] = [];
  private forward: number[] = [];
  private lastEdit: number | null = null;

  private push(stack: number[], position: number) {
    if (stack.at(-1) !== position) stack.push(position);
    if (stack.length > 80) stack.shift();
  }

  reset() {
    this.back.length = this.forward.length = 0;
    this.lastEdit = null;
  }

  change(map: (position: number) => number, editedAt?: number) {
    for (const stack of [this.back, this.forward]) {
      for (let index = 0; index < stack.length; index++) stack[index] = map(stack[index]);
    }
    this.lastEdit = editedAt ?? (this.lastEdit === null ? null : map(this.lastEdit));
  }

  jump(from: number, to: number) {
    if (from === to) return;
    this.push(this.back, from);
    this.forward.length = 0;
  }

  can(action: NavigationAction, current: number) {
    if (action === 'lastEdit') return this.lastEdit !== null && this.lastEdit !== current;
    return (action === 'navigateBack' ? this.back : this.forward).some(value => value !== current);
  }

  take(action: NavigationAction, current: number): number | null {
    if (action === 'lastEdit') {
      if (this.lastEdit === null || this.lastEdit === current) return null;
      this.jump(current, this.lastEdit);
      return this.lastEdit;
    }
    const reverse = action === 'navigateBack';
    const source = reverse ? this.back : this.forward;
    while (source.length) {
      const target = source.pop()!;
      if (target === current) continue;
      this.push(reverse ? this.forward : this.back, current);
      return target;
    }
    return null;
  }
}
