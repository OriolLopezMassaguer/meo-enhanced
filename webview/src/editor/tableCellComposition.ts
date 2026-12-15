/** One table has at most one native IME owner, including while focus is moving between cells. */
export class TableCellComposition {
  private owner: HTMLTextAreaElement | null = null;
  private readonly endedAt = new WeakMap<HTMLTextAreaElement, number>();

  get active(): HTMLTextAreaElement | null { return this.owner; }

  begin(input: HTMLTextAreaElement): void {
    if (input === this.owner) return;
    this.clear();
    this.owner = input;
    input.parentElement?.classList.add('is-cell-composing');
  }

  finish(input: HTMLTextAreaElement): boolean {
    // A late end from the previous input must not commit or release its successor.
    if (this.owner !== input) return false;
    this.clear();
    this.endedAt.set(input, performance.now());
    return true;
  }

  clear(): void {
    this.owner?.parentElement?.classList.remove('is-cell-composing');
    this.owner = null;
  }

  handlesKey(event: KeyboardEvent, input?: HTMLTextAreaElement): boolean {
    if (event.isComposing || event.keyCode === 229) return true;
    if (!input) return this.owner !== null;
    if (this.owner === input) return true;
    // Some IMEs emit the confirmation key again immediately after compositionend.
    const end = this.endedAt.get(input);
    return end !== undefined && (event.key === 'Enter' || event.key === ' ') && performance.now() - end < 100;
  }
}
