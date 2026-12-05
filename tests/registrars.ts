import type { McpServer } from '@modelcontextprotocol/server';
import { client as defaultClient, type SetlistClient } from '../src/client.js';
import { registerArtistTools } from '../src/tools/artists.js';
import { registerSetlistTools } from '../src/tools/setlists.js';
import { registerVenueTools } from '../src/tools/venues.js';
import { registerGeoTools } from '../src/tools/geo.js';
import { registerUserTools } from '../src/tools/users.js';
import { registerResolveTools } from '../src/tools/resolve.js';
import { registerAttendanceTools } from '../src/tools/attendance.js';
import { registerUrlTools } from '../src/tools/urls.js';
import { registerUtilityTools } from '../src/tools/utilities.js';

/**
 * Every registrar `src/index.ts` hands to `runMcp`, applied to one server — the
 * in-process tool surface the contract tests read via `listRegisteredTools`.
 */
export function registerAll(client: SetlistClient = defaultClient): (server: McpServer) => void {
  return (server) => {
    registerArtistTools(server, client);
    registerSetlistTools(server, client);
    registerVenueTools(server, client);
    registerGeoTools(server, client);
    registerUserTools(server, client);
    registerResolveTools(server, client);
    registerAttendanceTools(server, client);
    registerUrlTools(server);
    registerUtilityTools(server, client);
  };
}
