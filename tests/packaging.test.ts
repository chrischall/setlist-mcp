import { describe, it, expect, beforeAll } from 'vitest';
import { join } from 'node:path';
import {
  checkManifestRoster,
  checkPackaging,
  checkReleaseFiles,
  listRegisteredTools,
  type ListedTool,
} from '@chrischall/mcp-utils/test';
import { registerAll } from './registrars.js';

const root = join(import.meta.dirname, '..');

// The publish-time invariants that only fail once a tag exists (the fleet kit):
// package.json files/bin/repository; .claude-plugin/plugin.json declares
// `mcpServers` (never `mcp`) pointing at a real file; .mcp.json launches
// `npx -y setlist-mcp`, never a gitignored dist/ path; server.json's
// description fits the registry's 100 chars and a current schema; manifest.json
// is on the current mcpb schema.
describe('packaging', () => {
  it('passes the fleet packaging checks', () => {
    expect(checkPackaging({ root })).toEqual([]);
  });

  it('registers every version-bearing file with release-please', () => {
    expect(checkReleaseFiles({ root, versionFiles: ['src/version.ts'] })).toEqual([]);
  });
});

// The .mcpb directory/install UI reads manifest.json's tool list, so it must
// name exactly the tools the server registers — no more, no fewer.
describe('manifest.json tool roster', () => {
  let tools: ListedTool[] = [];
  beforeAll(async () => {
    tools = await listRegisteredTools(registerAll());
  });

  it('matches the registered tool set', () => {
    expect(checkManifestRoster({ root, registered: tools })).toEqual([]);
  });
});
