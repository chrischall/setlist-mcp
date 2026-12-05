import { defineFleetConfig } from '@chrischall/mcp-utils/test/vitest';

// The fleet preset (vitest defaults plus the `.claude/**` agent-worktree exclude).
// No coverage thresholds: this repo never enforced any, so only the reporters carry over.
export default defineFleetConfig({
  test: { coverage: { provider: 'v8', reporter: ['text', 'html'] } },
});
