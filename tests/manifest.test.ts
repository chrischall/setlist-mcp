import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// The tool roster and the schema/packaging checks live in packaging.test.ts
// (the fleet kit); this file keeps the env surface, which is this repo's own.

// The env surface each install path exposes. The server boots and serves
// tools/list without SETLIST_API_KEY (deferred config error) and the
// attendance + URL tools never need it, so no install path may demand it.
describe('manifest.json / server.json env surface', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as {
    server: { mcp_config: { env: Record<string, string> } };
    user_config: Record<string, { required?: boolean }>;
  };
  const serverJson = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8')) as {
    packages: { environmentVariables: { name: string; isRequired?: boolean }[] }[];
  };
  const serverVars = serverJson.packages[0].environmentVariables;
  const EXPECTED = [
    'FETCHPROXY_IDENTITY_DIR',
    'FETCHPROXY_WS_HOST',
    'FETCHPROXY_WS_PORT',
    'SETLIST_ACCEPT_LANGUAGE',
    'SETLIST_API_KEY',
    'SETLIST_DISABLE_FETCHPROXY',
    'SETLIST_SESSION_COOKIE',
  ];

  it('both surfaces declare the same env keys', () => {
    expect(Object.keys(manifest.server.mcp_config.env).sort()).toEqual(EXPECTED);
    expect(serverVars.map((v) => v.name).sort()).toEqual(EXPECTED);
  });

  it('declares nothing as required (every reader is optional)', () => {
    for (const [key, cfg] of Object.entries(manifest.user_config)) {
      expect(cfg.required, key).toBe(false);
    }
    for (const v of serverVars) expect(v.isRequired, v.name).toBe(false);
  });

  it('every user_config entry is wired into the server env', () => {
    const wired = Object.values(manifest.server.mcp_config.env).join(' ');
    for (const key of Object.keys(manifest.user_config)) {
      expect(wired, key).toContain(`\${user_config.${key}}`);
    }
  });
});
