import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { textOf } from '@chrischall/mcp-utils/test';
import { ApiError } from '@chrischall/mcp-utils';
import { client } from '../../src/client.js';
import { webClient } from '../../src/web-client.js';
import { registerAttendanceTools, parseAttendance, looksLoggedOut } from '../../src/tools/attendance.js';
import { createTestHarness } from '../helpers.js';

const NOT_ATTENDED = `<div><a class="nestedInverse btn btn-primary text-uppercase" title="Add this setlist to your attended shows." onclick="var x=1;wicketAjaxGet('/?5:attend-link', function(){});return false;">I was there</a></div>`;
const ATTENDED = `<div><a class="nestedInverse btn btn-info text-uppercase" title="Remove this setlist from your attended shows." onclick="wicketAjaxGet('/?5:remove-link', function(){});return false;">I was there</a></div>`;
// A logged-out setlist.fm page renders a sign-in link (and no authenticated
// attendance control). This is the mid-batch failure mode the bug describes.
const LOGGED_OUT = `<html><body><nav><a href="/signin">Log In</a> <a href="/signup">Sign Up</a></nav><h1>Some Show</h1></body></html>`;
// A page with neither the control nor a sign-in link (e.g. a throttle/error
// interstitial) — the cause is ambiguous, so we keep the generic message.
const UNEXPECTED = `<html><body>503 Service Temporarily Unavailable</body></html>`;

describe('parseAttendance', () => {
  it('reads the not-attended control', () => {
    expect(parseAttendance(NOT_ATTENDED)).toEqual({ ajaxUrl: '/?5:attend-link', attended: false });
  });
  it('reads the attended control', () => {
    expect(parseAttendance(ATTENDED)).toEqual({ ajaxUrl: '/?5:remove-link', attended: true });
  });
  it('decodes HTML entities in the url', () => {
    expect(parseAttendance(NOT_ATTENDED.replace('attend-link', 'a&amp;b'))?.ajaxUrl).toBe('/?5:a&b');
  });
  it('returns null when no control is present', () => {
    expect(parseAttendance('<html>no attendance here</html>')).toBeNull();
  });
});

describe('looksLoggedOut', () => {
  it('detects a logged-out page by its sign-in link', () => {
    expect(looksLoggedOut(LOGGED_OUT)).toBe(true);
  });
  it('does not flag a logged-in page (has the attendance control, no sign-in link)', () => {
    expect(looksLoggedOut(NOT_ATTENDED)).toBe(false);
    expect(looksLoggedOut(ATTENDED)).toBe(false);
  });
  it('does not flag an ambiguous page with neither control nor sign-in link', () => {
    expect(looksLoggedOut(UNEXPECTED)).toBe(false);
  });
});

describe('attendance tools', () => {
  const meta = { url: 'https://www.setlist.fm/setlist/a/2025/v-1234.html', artist: { name: 'A' }, eventDate: '2025-01-01', venue: { name: 'V', city: { name: 'C' } } };
  const mockApi = vi.spyOn(client, 'request').mockResolvedValue(meta as never);
  const mockPage = vi.spyOn(webClient, 'fetchPage').mockResolvedValue('');
  const mockAjax = vi.spyOn(webClient, 'wicketAjaxGet').mockResolvedValue('<ajax-response/>');
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(() => { mockApi.mockClear().mockResolvedValue(meta as never); mockPage.mockReset(); mockAjax.mockClear().mockResolvedValue('<ajax-response/>'); });
  afterAll(async () => { if (harness) await harness.close(); });
  const parse = (r: Parameters<typeof textOf>[0]) => JSON.parse(textOf(r));

  it('setup', async () => { harness = await createTestHarness((s) => registerAttendanceTools(s, client)); });

  it('mark toggles when not attended and verifies via re-read', async () => {
    mockPage.mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(ATTENDED);
    const out = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ setlistId: '1234', attended: true, changed: true, verified: true });
    expect(mockAjax).toHaveBeenCalledTimes(1);
    const [ajaxPath, baseUrl] = mockAjax.mock.calls[0];
    expect(ajaxPath).toBe('/?5:attend-link');
    expect(baseUrl).toBe('setlist/a/2025/v-1234.html');
  });

  it('mark is a no-op when already attended (no write)', async () => {
    mockPage.mockResolvedValue(ATTENDED);
    const out = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: true, changed: false, verified: true });
    expect(mockAjax).not.toHaveBeenCalled();
  });

  it('unmark is a no-op when not attended, and still reports verified', async () => {
    mockPage.mockResolvedValue(NOT_ATTENDED);
    const out = parse(await harness.callTool('setlist_unmark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: false, changed: false, verified: true });
    expect(mockAjax).not.toHaveBeenCalled();
  });

  // The result contract changed in #208: `attended` is the OBSERVED state and
  // may be null, and `changed` is false when the toggle is unverified. Callers
  // only learn that from the description, so pin it there.
  it('both descriptions document the verified / nullable-attended result contract', async () => {
    const { tools } = await harness.client.listTools();
    for (const name of ['setlist_mark_attended', 'setlist_unmark_attended']) {
      const d = tools.find((t) => t.name === name)!.description!;
      expect(d, name).toMatch(/`verified`/);
      expect(d, name).toMatch(/`attended`[^.]*null/);
      expect(d, name).toMatch(/`changed`/);
    }
  });

  // A reversible toggle on your own account: no `confirm` gate (the
  // confirmation-gate audit, 2026-09-24). A boolean `confirm` is the
  // deprecated, model-satisfiable gate the fleet CI lint now rejects.
  it('neither tool takes a confirm input', async () => {
    const { tools } = await harness.client.listTools();
    for (const name of ['setlist_mark_attended', 'setlist_unmark_attended']) {
      const tool = tools.find((t) => t.name === name);
      expect(tool, name).toBeDefined();
      expect(Object.keys(tool!.inputSchema.properties ?? {}), name).toEqual(['setlistId']);
      expect(tool!.description, name).not.toMatch(/confirm|dry.?run/i);
    }
  });

  it('mark writes on the first call — there is no dry-run step', async () => {
    mockPage.mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(ATTENDED);
    const out = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: true, changed: true, verified: true });
    expect(out).not.toHaveProperty('dryRun');
    expect(mockAjax).toHaveBeenCalledTimes(1);
  });

  it('unmark toggles when attended', async () => {
    mockPage.mockResolvedValueOnce(ATTENDED).mockResolvedValueOnce(NOT_ATTENDED);
    const out = parse(await harness.callTool('setlist_unmark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: false, changed: true, verified: true });
    expect(mockAjax).toHaveBeenCalledTimes(1);
  });

  it('raises a distinct session-expired error when the page renders logged-out', async () => {
    mockPage.mockResolvedValue(LOGGED_OUT);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    const text = (res.content[0] as { text: string }).text;
    expect(text).toMatch(/signed out|logged-out/i);
    expect(text).toMatch(/re-copy SETLIST_SESSION_COOKIE/i);
    // No write should be attempted once we know the session is dead.
    expect(mockAjax).not.toHaveBeenCalled();
  });

  it('keeps the generic message when the control is missing for an ambiguous reason', async () => {
    mockPage.mockResolvedValue(UNEXPECTED);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    const text = (res.content[0] as { text: string }).text;
    expect(text).toMatch(/rate-limited|layout/i);
    expect(text).toMatch(/control/i);
  });

  // An unverified write must report the OBSERVED state, never the desired one —
  // a model summarizing `attended: true, changed: true` reports success.
  it('reports the observed state (not the desired one) when the re-read shows no change', async () => {
    mockPage.mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(NOT_ATTENDED);
    const out = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: false, changed: false, verified: false });
    expect(out.warning).toMatch(/did not confirm/i);
    expect(mockAjax).toHaveBeenCalledTimes(1);
  });

  it('reports attended: null when the re-read is ambiguous (no control, not logged-out)', async () => {
    mockPage.mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(UNEXPECTED);
    const out = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: null, changed: false, verified: false });
    expect(out.warning).toMatch(/did not confirm/i);
  });

  it('raises the session-expired error when the verification re-read renders logged-out', async () => {
    mockPage.mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(LOGGED_OUT);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    const text = (res.content[0] as { text: string }).text;
    expect(text).toMatch(/could not be verified/i);
    expect(text).toMatch(/signed out|logged-out/i);
    expect(mockAjax).toHaveBeenCalledTimes(1);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Re-lifting an expired browser session
// ────────────────────────────────────────────────────────────────────────────
//
// looksLoggedOut() already detected the dead session and raised an actionable
// error — but nothing acted on it. The fetchproxy cookie was resolved once and
// cached on the client "for the process", so every later call replayed the
// same dead cookie. The user's only recourse was restarting the MCP, even
// though the browser usually still held a live session.
describe('attendance — expired browser session', () => {
  const meta = { url: 'https://www.setlist.fm/setlist/a/2025/v-1234.html', artist: { name: 'A' }, eventDate: '2025-01-01', venue: { name: 'V', city: { name: 'C' } } };
  const mockApi = vi.spyOn(client, 'request').mockResolvedValue(meta as never);
  const mockPage = vi.spyOn(webClient, 'fetchPage').mockResolvedValue('');
  const mockAjax = vi.spyOn(webClient, 'wicketAjaxGet').mockResolvedValue('<ajax-response/>');
  let mockRelift: ReturnType<typeof vi.spyOn>;
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(() => {
    mockApi.mockClear().mockResolvedValue(meta as never);
    mockPage.mockReset();
    mockAjax.mockClear().mockResolvedValue('<ajax-response/>');
    mockRelift = vi.spyOn(webClient, 'relift');
    mockRelift.mockClear();
  });
  afterAll(async () => { if (harness) await harness.close(); });
  const parse = (r: Parameters<typeof textOf>[0]) => JSON.parse(textOf(r));

  it('setup', async () => { harness = await createTestHarness((s) => registerAttendanceTools(s, client)); });

  it('re-lifts and re-reads once when the page renders logged-out', async () => {
    mockRelift.mockResolvedValue(true); // a browser-lifted cookie: renewable
    mockPage.mockResolvedValueOnce(LOGGED_OUT).mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(ATTENDED);

    const out = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: true, changed: true, verified: true });
    expect(mockRelift).toHaveBeenCalledTimes(1);
    // logged-out read, re-read after the re-lift, verification re-read
    expect(mockPage).toHaveBeenCalledTimes(3);
  });

  it('still fails when the session is genuinely dead after the re-lift', async () => {
    mockRelift.mockResolvedValue(true);
    mockPage.mockResolvedValue(LOGGED_OUT);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    expect((res.content[0] as { text: string }).text).toMatch(/signed out|logged-out/i);
    // Exactly one retry — no loop.
    expect(mockPage).toHaveBeenCalledTimes(2);
  });

  it('does NOT retry an env-supplied cookie — it is static', async () => {
    mockRelift.mockResolvedValue(false); // nothing renewable to drop
    mockPage.mockResolvedValue(LOGGED_OUT);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    expect((res.content[0] as { text: string }).text).toMatch(/signed out|logged-out/i);
    expect(mockPage).toHaveBeenCalledTimes(1);
  });

  it('leaves the ambiguous no-control case alone (no re-lift)', async () => {
    // Neither a control nor a sign-in link: a throttle/interstitial, not an
    // expiry. Burning a bridge round-trip on it would be wrong.
    mockRelift.mockResolvedValue(true);
    mockPage.mockResolvedValue(UNEXPECTED);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    expect((res.content[0] as { text: string }).text).toMatch(/Could not find the attendance control/i);
    expect(mockRelift).not.toHaveBeenCalled();
    expect(mockPage).toHaveBeenCalledTimes(1);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// A 5xx on the toggle is ambiguous — it may have been applied
// ────────────────────────────────────────────────────────────────────────────
//
// The attendance anchor is a toggle. A gateway 502/504 can arrive AFTER the
// origin committed the change, so a blind replay flips attendance back. The
// tool must re-read the page and only re-toggle when the state is still wrong.
describe('attendance — 5xx on the toggle', () => {
  const meta = { url: 'https://www.setlist.fm/setlist/a/2025/v-1234.html', artist: { name: 'A' }, eventDate: '2025-01-01', venue: { name: 'V', city: { name: 'C' } } };
  const mockApi = vi.spyOn(client, 'request').mockResolvedValue(meta as never);
  const mockPage = vi.spyOn(webClient, 'fetchPage').mockResolvedValue('');
  const mockAjax = vi.spyOn(webClient, 'wicketAjaxGet').mockResolvedValue('<ajax-response/>');
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(() => { mockApi.mockClear().mockResolvedValue(meta as never); mockPage.mockReset(); mockAjax.mockReset().mockResolvedValue('<ajax-response/>'); });
  afterAll(async () => { if (harness) await harness.close(); });
  const parse = (r: Parameters<typeof textOf>[0]) => JSON.parse(textOf(r));
  const gateway = () => new ApiError(504, 'setlist.fm (web) error 504');

  it('setup', async () => { harness = await createTestHarness((s) => registerAttendanceTools(s, client)); });

  it('does not re-toggle when the 5xx toggle was in fact applied', async () => {
    mockAjax.mockRejectedValueOnce(gateway());
    mockPage.mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(ATTENDED);
    const out = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: true, changed: true, verified: true });
    expect(mockAjax).toHaveBeenCalledTimes(1);
  });

  it('re-toggles with the freshly rendered control when the 5xx toggle was not applied', async () => {
    const FRESH = NOT_ATTENDED.replace('/?5:attend-link', '/?6:attend-link');
    mockAjax.mockRejectedValueOnce(gateway());
    mockPage.mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(FRESH).mockResolvedValueOnce(ATTENDED);
    const out = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(out).toMatchObject({ attended: true, changed: true, verified: true });
    expect(mockAjax).toHaveBeenCalledTimes(2);
    expect(mockAjax.mock.calls[1][0]).toBe('/?6:attend-link');
  });

  it('errors (never claims success) when every toggle attempt 5xxs and the state never changes', async () => {
    mockAjax.mockRejectedValue(gateway());
    mockPage.mockResolvedValue(NOT_ATTENDED);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    expect((res.content[0] as { text: string }).text).toMatch(/504/);
    expect(mockAjax.mock.calls.length).toBeGreaterThan(1);
    expect(mockAjax.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('surfaces session-expired (not the raw 5xx) when the re-read after a 5xx toggle renders logged-out', async () => {
    mockAjax.mockRejectedValueOnce(gateway());
    mockPage.mockResolvedValueOnce(NOT_ATTENDED).mockResolvedValueOnce(LOGGED_OUT);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    const text = (res.content[0] as { text: string }).text;
    expect(text).toMatch(/could not be verified/i);
    expect(text).toMatch(/signed out|logged-out/i);
    expect(text).not.toMatch(/504/);
    // Never re-toggles blind: the logged-out page has no control to replay.
    expect(mockAjax).toHaveBeenCalledTimes(1);
  });

  it('does not swallow a non-5xx toggle failure', async () => {
    mockAjax.mockRejectedValueOnce(new ApiError(403, 'setlist.fm (web) error 403'));
    mockPage.mockResolvedValue(NOT_ATTENDED);
    const res = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(res.isError).toBeTruthy();
    expect(mockAjax).toHaveBeenCalledTimes(1);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Concurrent writes to the same setlist
// ────────────────────────────────────────────────────────────────────────────
//
// setAttendance reads the control, decides, then fires a TOGGLE. The web
// client's throttle serializes individual requests but not that sequence, so
// two parallel marks both saw "not attended", both toggled, and cancelled out.
describe('attendance — concurrent writes', () => {
  const meta = { url: 'https://www.setlist.fm/setlist/a/2025/v-1234.html', artist: { name: 'A' }, eventDate: '2025-01-01', venue: { name: 'V', city: { name: 'C' } } };
  const mockApi = vi.spyOn(client, 'request').mockResolvedValue(meta as never);
  const mockPage = vi.spyOn(webClient, 'fetchPage').mockResolvedValue('');
  const mockAjax = vi.spyOn(webClient, 'wicketAjaxGet').mockResolvedValue('<ajax-response/>');
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  const tick = () => new Promise((r) => setTimeout(r, 2));
  let attended: boolean;

  beforeEach(() => {
    attended = false;
    mockApi.mockClear().mockResolvedValue(meta as never);
    // A tiny fake server: the page reflects the state, the toggle flips it.
    mockPage.mockReset().mockImplementation(async () => { await tick(); return attended ? ATTENDED : NOT_ATTENDED; });
    mockAjax.mockReset().mockImplementation(async () => { await tick(); attended = !attended; return '<ajax-response/>'; });
  });
  afterAll(async () => { if (harness) await harness.close(); });
  const parse = (r: Parameters<typeof textOf>[0]) => JSON.parse(textOf(r));

  it('setup', async () => { harness = await createTestHarness((s) => registerAttendanceTools(s, client)); });

  it('two parallel marks of the same setlist leave it attended (second is a no-op)', async () => {
    const [a, b] = await Promise.all([
      harness.callTool('setlist_mark_attended', { setlistId: '1234' }),
      harness.callTool('setlist_mark_attended', { setlistId: '1234' }),
    ]);
    expect(attended).toBe(true);
    expect(mockAjax).toHaveBeenCalledTimes(1);
    expect([parse(a).changed, parse(b).changed].sort()).toEqual([false, true]);
  });

  it('a mark and an unmark racing apply in order rather than toggling blindly', async () => {
    const [m, u] = await Promise.all([
      harness.callTool('setlist_mark_attended', { setlistId: '1234' }),
      harness.callTool('setlist_unmark_attended', { setlistId: '1234' }),
    ]);
    expect(parse(m)).toMatchObject({ changed: true, verified: true });
    expect(parse(u)).toMatchObject({ attended: false, changed: true, verified: true });
    expect(attended).toBe(false);
  });

  it('a failed write does not wedge later writes to the same setlist', async () => {
    mockAjax.mockRejectedValueOnce(new Error('boom'));
    const first = await harness.callTool('setlist_mark_attended', { setlistId: '1234' });
    expect(first.isError).toBeTruthy();
    const second = parse(await harness.callTool('setlist_mark_attended', { setlistId: '1234' }));
    expect(second).toMatchObject({ attended: true, changed: true, verified: true });
  });
});
