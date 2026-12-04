// The server's MCP `instructions`: sent to the client once, at initialize
// (mcp-utils' `instructions` option on runMcp, 3.11), so the rules that hold
// across every tool live in one place instead of riding on each description.
//
// The attribution rule is stated here in full. Each data tool still carries a
// short ATTRIBUTION_NOTE (src/attribution.ts), because a client that drops
// server instructions — mcp-host's aggregate connector sends its own — must
// still attribute: the API terms bind wherever the data is shown.
export const SERVER_INSTRUCTIONS = [
  'setlist.fm concert setlists, artists, venues and cities.',
  "Attribution (setlist.fm's API terms): when you present this data, cite each result's setlist.fm `url` as a clickable source link — followable attribution, no nofollow. If a result has no `url`, link to https://www.setlist.fm instead.",
  'Finding a show: setlist_search_setlists takes any mix of artist, venue, city, country, tour, date or year; artistName + date can span cities, so add a city or venue to pin it. For several shows at once, use setlist_resolve_concerts (up to 24 in one call) rather than searching each. A pasted setlist link goes through setlist_id_from_url.',
  'IDs chain: setlist_search_artists gives an mbid for setlist_get_artist_setlists; setlist_search_venues a venue ID for setlist_get_venue_setlists; setlist_search_cities a geoId to use as cityId; setlist_search_countries a countryCode.',
  "A setlist with hasSongs: false is an empty stub page — no songs logged yet; say so rather than presenting it as the show's set.",
  "setlist_mark_attended / setlist_unmark_attended change the user's own account and need their setlist.fm session; report success only when `verified` is true.",
].join('\n');
