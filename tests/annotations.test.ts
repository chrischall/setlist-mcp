import { describe, it, expect, beforeAll } from 'vitest';
import { annotationProblems, listRegisteredTools, type ListedTool } from '@chrischall/mcp-utils/test';
import { registerAll } from './registrars.js';

const WRITES = ['setlist_mark_attended', 'setlist_unmark_attended'];

// Fleet convention: every tool states its hints explicitly (via toolAnnotations)
// so a client never falls back to spec defaults — notably destructiveHint,
// which defaults to TRUE whenever readOnlyHint is false. The shared rules are
// the kit's (annotationProblems); this file keeps the repo's own decisions.
describe('tool annotations', () => {
  let tools: ListedTool[] = [];
  beforeAll(async () => {
    tools = await listRegisteredTools(registerAll());
  });
  const tool = (name: string) => tools.find((t) => t.name === name)!;

  it('meets the fleet annotation rules', () => {
    expect(annotationProblems(tools)).toEqual([]);
  });

  it('only the attendance toggles write, and every tool states an idempotent hint', () => {
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(!WRITES.includes(t.name));
      expect(typeof t.annotations?.idempotentHint, t.name).toBe('boolean');
    }
  });

  it('the attendance toggles are reversible, so not destructive', () => {
    for (const name of WRITES) {
      expect(tool(name).annotations?.destructiveHint, name).toBe(false);
      expect(tool(name).annotations?.openWorldHint, name).toBe(true);
    }
  });

  it('write descriptions name both auth paths and the real verification step', () => {
    for (const name of WRITES) {
      const d = tool(name).description ?? '';
      expect(d, name).toMatch(/SETLIST_SESSION_COOKIE/);
      expect(d, name).toMatch(/browser/i);
      expect(d, name).toMatch(/re-reading the setlist page/i);
      expect(d, name).not.toMatch(/attended list\./i);
    }
  });
});
