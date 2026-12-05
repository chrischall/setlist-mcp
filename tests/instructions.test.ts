import { describe, it, expect, afterAll } from 'vitest';
import { SERVER_INSTRUCTIONS } from '../src/instructions.js';
import { ATTRIBUTION_NOTE } from '../src/attribution.js';
import { registerArtistTools } from '../src/tools/artists.js';
import { registerSetlistTools } from '../src/tools/setlists.js';
import { registerVenueTools } from '../src/tools/venues.js';
import { registerGeoTools } from '../src/tools/geo.js';
import { registerUserTools } from '../src/tools/users.js';
import { registerResolveTools } from '../src/tools/resolve.js';
import { registerAttendanceTools } from '../src/tools/attendance.js';
import { registerUrlTools } from '../src/tools/urls.js';
import { registerUtilityTools } from '../src/tools/utilities.js';
import { client } from '../src/client.js';
import { createTestHarness } from '@chrischall/mcp-utils/test';

// The server's MCP instructions (src/instructions.ts): the attribution rule in
// full and how the tools chain, sent once at initialize. tests/server-boot.test.ts
// checks the built server really sends them.
describe('server instructions', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  afterAll(async () => {
    if (harness) await harness.close();
  });

  it('carry the full attribution rule, fallback link included', () => {
    expect(SERVER_INSTRUCTIONS).toContain('followable attribution');
    expect(SERVER_INSTRUCTIONS).toContain('no nofollow');
    expect(SERVER_INSTRUCTIONS).toContain('https://www.setlist.fm');
  });

  it('name only tools this server registers', async () => {
    harness = await createTestHarness(
      (server) => {
        registerArtistTools(server, client);
        registerSetlistTools(server, client);
        registerVenueTools(server, client);
        registerGeoTools(server, client);
        registerUserTools(server, client);
        registerResolveTools(server, client);
        registerAttendanceTools(server, client);
        registerUrlTools(server);
        registerUtilityTools(server, client);
      },
      { instructions: SERVER_INSTRUCTIONS },
    );
    expect(harness.client.getInstructions()).toBe(SERVER_INSTRUCTIONS);
    const registered = new Set((await harness.listTools()).map((t) => t.name));
    const named = SERVER_INSTRUCTIONS.match(/setlist_[a-z_]+/g) ?? [];
    expect(named.length).toBeGreaterThan(0);
    for (const n of named) expect(registered.has(n), `${n} is not a registered tool`).toBe(true);
  });

  it('leave each tool a short attribution note, so a client that drops instructions still attributes', () => {
    expect(ATTRIBUTION_NOTE).toContain('followable attribution');
    expect(ATTRIBUTION_NOTE.length).toBeLessThan(140);
  });
});
