// setlist.fm API terms require a *followable* attribution link wherever their
// data appears (no nofollow): https://www.setlist.fm/help/api-terms. Every
// setlist/artist/venue object carries a `url`, and it survives BOTH view rungs
// — `full` is untouched, and compact's `stripMediaUrls` removes only
// media-named keys and image-extension URLs, neither of which `url` is
// (`tests/view.test.ts` pins that).
//
// The rule in full is in the server instructions (src/instructions.ts), sent
// once at initialize. This short form is still appended to each data tool's
// description (not to setlist_healthcheck or setlist_id_from_url), because a
// client that drops server instructions — mcp-host's aggregate connector — must
// still attribute.
export const ATTRIBUTION_NOTE =
  " Cite each result's setlist.fm `url` as a followable attribution link (API terms; no `url`: https://www.setlist.fm).";
