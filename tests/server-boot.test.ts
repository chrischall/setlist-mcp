import { join } from 'node:path';
import { defineServerBootSuite } from '@chrischall/mcp-utils/test';
import { SERVER_INSTRUCTIONS } from '../src/instructions.js';

// End-to-end boot guard (the fleet suite): spawns the REAL built artifacts and
// confirms they answer initialize + tools/list, exactly as an MCP host does at
// install time. The npm bin boots with node_modules; dist/bundle.js boots alone
// in a temp dir WITHOUT them (an eager-import crash in the .mcpb fails here).
// SETLIST_API_KEY is blanked: boot must survive no credentials (deferred
// config error), and initialize must carry the server instructions.
defineServerBootSuite({
  root: join(import.meta.dirname, '..'),
  minTools: 10, // a floor, never the exact count
  mustInclude: ['setlist_healthcheck'],
  blankEnv: ['SETLIST_API_KEY'],
  instructions: SERVER_INSTRUCTIONS,
});
