import { describe, it, expect, beforeAll } from 'vitest';
import { expectMintHintContract, listRegisteredTools, mintHintReport, type ListedTool } from '@chrischall/mcp-utils/test';
import type { SetlistClient } from '../../src/client.js';
import { registerAll } from '../registrars.js';

/**
 * Context-group hints (`_meta.mint`, the mcp-host context-groups contract),
 * read off `tools/list`. The contract rules (shape, one domain, alias limits,
 * at most one canonical read per intent, a hint on every tool but the
 * healthcheck) are the shared kit's; this file keeps the decisions.
 *
 * The intent every tool declares — this table is the assertion. setlist.fm is
 * a historical record of concerts that already happened: nothing in it is a
 * person's news, due date or upcoming schedule, so every read is a lookup and
 * nothing is canonical.
 */
const EXPECTED_BY_INTENT: Record<string, string[]> = {
  lookup: [
    'setlist_get_artist',
    'setlist_get_artist_setlists',
    'setlist_get_city',
    'setlist_get_setlist',
    'setlist_get_setlist_version',
    'setlist_get_user',
    'setlist_get_user_attended',
    'setlist_get_user_edited',
    'setlist_get_venue',
    'setlist_get_venue_setlists',
    'setlist_resolve_concerts',
    'setlist_search_artists',
    'setlist_search_cities',
    'setlist_search_countries',
    'setlist_search_setlists',
    'setlist_search_venues',
  ],
  other: ['setlist_id_from_url'],
  change: ['setlist_mark_attended', 'setlist_unmark_attended'],
};

let tools: ListedTool[] = [];
beforeAll(async () => {
  tools = await listRegisteredTools(registerAll({} as SetlistClient));
});

const mintOf = (name: string) => tools.find((t) => t.name === name)?._meta?.mint as Record<string, unknown> | undefined;

describe('_meta.mint on tools/list', () => {
  it('meets the host contract, all in the family domain', () => {
    expectMintHintContract(tools, { prefix: 'setlist', domain: 'family' });
  });

  it('declares the intended intent for every tool', () => {
    const byIntent = mintHintReport(tools, { prefix: 'setlist' }).byIntent;
    const sorted = (r: Record<string, string[]>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, [...v].sort()]));
    expect(sorted(byIntent)).toEqual(sorted(EXPECTED_BY_INTENT));
  });

  it('marks nothing canonical, takes no subject and offers no brief view', () => {
    // setlist.fm records shows that already happened; no read answers a
    // what's-new/due/on question, so no canonical read, no brief view and no
    // subject (it has no listable set of people or accounts either).
    expect(mintHintReport(tools, { prefix: 'setlist' }).canonical).toEqual([]);
    for (const t of tools) {
      expect(mintOf(t.name)?.subject, t.name).toBeUndefined();
      const view = t.inputSchema?.properties?.view as { enum?: unknown[] } | undefined;
      expect(view?.enum ?? [], t.name).not.toContain('brief');
    }
  });

  it('carries the words a person says', () => {
    const aliases = (name: string) => mintOf(name)?.aliases as string[];
    for (const name of ['setlist_search_setlists', 'setlist_get_setlist', 'setlist_get_artist_setlists', 'setlist_resolve_concerts']) {
      expect(aliases(name), name).toEqual(expect.arrayContaining(['concert', 'setlist', 'gig']));
    }
    expect(aliases('setlist_search_venues')).toEqual(expect.arrayContaining(['venue']));
    expect(aliases('setlist_get_user_attended')).toEqual(expect.arrayContaining(['my concerts', 'shows i went to']));
    for (const name of ['setlist_mark_attended', 'setlist_unmark_attended']) {
      expect(aliases(name), name).toEqual(expect.arrayContaining(['i was there', 'attended']));
    }
  });

  it('leaves the healthcheck unhinted', () => {
    expect(mintOf('setlist_healthcheck')).toBeUndefined();
  });
});
