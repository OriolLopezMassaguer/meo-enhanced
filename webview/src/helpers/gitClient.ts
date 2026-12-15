import type { GitBaselineChangedEvent, GitBaselinePayload } from '../../../src/protocol/git';

interface GitClient {
  readonly baseline: GitBaselinePayload | undefined;
  handleMessage: (message: GitBaselineChangedEvent, options?: { editor?: any }) => boolean;
}

export function createGitClient(): GitClient {
  let baseline: GitBaselinePayload | undefined;
  let baselineGeneration = -1;

  const handleMessage = (
    message: GitBaselineChangedEvent,
    { editor }: { editor?: any } = {}
  ): boolean => {
    if (message.type !== 'gitBaselineChanged') {
      return false;
    }
    const incomingGeneration = Number.isFinite(message.payload?.generation)
      ? Number(message.payload.generation)
      : 0;
    if (incomingGeneration < baselineGeneration) {
      return true;
    }
    baselineGeneration = incomingGeneration;
    baseline = message.payload;
    editor?.setGitBaseline(baseline);
    return true;
  };

  return { get baseline() { return baseline; }, handleMessage };
}
