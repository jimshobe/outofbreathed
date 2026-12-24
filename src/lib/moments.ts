import { env } from 'cloudflare:workers';
import { assemblePage, monthStart, fmtDay, withMusings, type SetInfo, type Entry, type MusingInfo } from './timeline';

/** The fields a viewer may see. Exact lat/lng are deliberately never selected. */
export interface MomentView {
  id: string;
  kind: 'photo' | 'video';
  taken_at: string;
  place_name: string | null;
  category: string | null;
  /** All categories, primary first (may be empty). */
  categories: string[];
  caption: string | null;
  media_key: string | null;
  thumb_key: string | null;
  youtube_id: string | null;
  source: 'site' | 'youtube';
  width: number | null;
  height: number | null;
  set_id: string | null;
  set_pos: number | null;
  /** Where the photo was taken, as shown on the map. */
  display_lat: number | null;
  display_lng: number | null;
  /** The ~100 m map spot it belongs to (see Place). */
  spot_lat: number | null;
  spot_lng: number | null;
  /** Inside a privacy zone: place and position are the zone's suburb. */
  zoned: number;
}

// Viewer-facing queries read moments_public (see migrations/0010_zones.sql): zoned moments show their
// zone's suburb name, and exact lat/lng aren't available at all.
const PUBLIC = 'moments_public AS moments';

const MOMENT_COLUMNS = `id, kind, taken_at, place_name, category, caption, media_key, thumb_key, youtube_id, source, width, height, set_id, set_pos,
  display_lat, display_lng, round(display_lat, 3) AS spot_lat, round(display_lng, 3) AS spot_lng, zoned,
  (SELECT group_concat(category) FROM moment_categories WHERE moment_id = moments.id) AS categories`;

/** Newest first (optionally only those older than `before`); or every moment of one set, oldest first. */
export async function listMoments(opts: { limit?: number; setId?: string; before?: string } = {}): Promise<MomentView[]> {
  const stmt = opts.setId
    ? env.DB.prepare(`SELECT ${MOMENT_COLUMNS} FROM ${PUBLIC} WHERE set_id = ? ORDER BY set_pos IS NULL, set_pos, taken_at`).bind(opts.setId)
    : env.DB.prepare(`SELECT ${MOMENT_COLUMNS} FROM ${PUBLIC} WHERE taken_at < ? ORDER BY taken_at DESC LIMIT ?`).bind(opts.before ?? '9999', opts.limit ?? 200);
  return withCategories((await stmt.all<Row>()).results);
}

export const mediaUrl = (key: string) => `/media/${key.split('/').map(encodeURIComponent).join('/')}`;

export { fmtDay } from './timeline';

/** What the lightbox needs for one photo or YouTube video (which plays in the lightbox as a player). */
export const lbItem = (m: MomentView) => ({
  id: m.id,
  src: m.media_key ? mediaUrl(m.media_key) : null,
  youtube: m.media_key ? null : m.youtube_id,
  caption: m.caption,
  meta: [fmtDay(m.taken_at), m.place_name?.toLowerCase()].filter(Boolean).join(' · '),
});

export async function listSets(): Promise<SetInfo[]> {
  const { results } = await env.DB.prepare('SELECT id, title, caption, cover_id, route_km, route_secs, route_climb_m FROM sets ORDER BY title').all<SetInfo>();
  return results;
}

/** Number of moments in each set, by set id. */
export async function setCounts(): Promise<Map<string, number>> {
  const { results } = await env.DB.prepare('SELECT set_id, count(*) AS n FROM moments WHERE set_id IS NOT NULL GROUP BY set_id').all<{ set_id: string; n: number }>();
  return new Map(results.map((r) => [r.set_id, r.n]));
}

/** Owner view of each set's photos: ids, distinct place names, and one GPS position (for nearby suggestions). */
export async function setPlaces(): Promise<Map<string, { ids: string[]; names: string[]; lat: number | null; lng: number | null }>> {
  const { results } = await env.DB.prepare('SELECT set_id, id, place_name, lat, lng FROM moments WHERE set_id IS NOT NULL ORDER BY taken_at')
    .all<{ set_id: string; id: string; place_name: string | null; lat: number | null; lng: number | null }>();
  const out = new Map<string, { ids: string[]; names: string[]; lat: number | null; lng: number | null }>();
  for (const r of results) {
    const s = out.get(r.set_id) ?? { ids: [], names: [], lat: null, lng: null };
    s.ids.push(r.id);
    if (r.place_name && !s.names.includes(r.place_name)) s.names.push(r.place_name);
    if (s.lat == null && r.lat != null) { s.lat = r.lat; s.lng = r.lng; }
    out.set(r.set_id, s);
  }
  return out;
}

/** A set's public route (zone-trimmed JSON), if it has one. */
export async function getSetRoute(id: string): Promise<[number, number][][] | null> {
  const r = await env.DB.prepare('SELECT route FROM sets WHERE id = ?').bind(id).first<{ route: string | null }>();
  return r?.route ? JSON.parse(r.route) : null;
}

export async function getSet(id: string): Promise<SetInfo | null> {
  return env.DB.prepare('SELECT id, title, caption, cover_id, route_km, route_secs, route_climb_m FROM sets WHERE id = ?').bind(id).first<SetInfo>();
}

// ---- Timeline pages ----

const PAGE_SIZE = 120;

/** Moments matching a category: tagged with it, or in a set where any moment is (so sets stay whole). */
const CATEGORY_FILTER = `(id IN (SELECT moment_id FROM moment_categories WHERE category = ?)
  OR set_id IN (SELECT m2.set_id FROM moments m2 JOIN moment_categories c ON c.moment_id = m2.id WHERE c.category = ? AND m2.set_id IS NOT NULL))`;

type Row = Omit<MomentView, 'categories'> & { categories: string | null };
const withCategories = (results: Row[]): MomentView[] =>
  results.map((m) => ({ ...m, categories: [...new Set([m.category, ...(m.categories ?? '').split(',')].filter((c): c is string => !!c))] }));

export interface TimelinePage {
  entries: Entry<MomentView>[];
  /** Cursor for the next (older) page, or null at the end. */
  older: string | null;
}

/** Published musings written in [from, before), newest first. */
const musingsBetween = async (before: string, from: string, limit = 500) => (await env.DB.prepare(
  // Compared on the 19-character local time, since cursors carry no offset.
  'SELECT id, title, body, written_at, set_id FROM musings WHERE published = 1 AND substr(written_at, 1, 19) < ? AND substr(written_at, 1, 19) >= ? ORDER BY written_at DESC LIMIT ?',
).bind(before, from, limit).all<MusingInfo>()).results;

/** The timeline filter that shows only musings (alongside the photo tags). */
export const MUSINGS = 'musings';
const MUSINGS_PAGE = 30;

/**
 * Up to ~PAGE_SIZE moments older than `before`, extended to whole months, with sets kept whole, plus the
 * musings written in the same span. `category` 'musings' pages through musings alone. `year` keeps to
 * that year; a set reaching into it from another year is shown whole.
 */
export async function timelinePage(opts: { before?: string; category?: string; year?: string }): Promise<TimelinePage> {
  const yearEnd = opts.year ? `${Number(opts.year) + 1}-01-01T00:00:00` : '9999';
  const before = [opts.before ?? '9999', yearEnd].sort()[0];
  const floor = opts.year ? `${opts.year}-01-01T00:00:00` : '';
  if (opts.category === MUSINGS) {
    const list = await musingsBetween(before, floor, MUSINGS_PAGE + 1);
    const page = list.slice(0, MUSINGS_PAGE);
    return { entries: withMusings([], page), older: list.length > MUSINGS_PAGE ? page[page.length - 1].written_at.slice(0, 19) : null };
  }
  const where = (extra: string) => `WHERE taken_at < ? AND taken_at >= ? ${extra} ${opts.category ? `AND ${CATEGORY_FILTER}` : ''}`;
  const args = (...a: unknown[]) => [floor, ...a, ...(opts.category ? [opts.category, opts.category] : [])];
  // Musings show in the unfiltered timeline only; on the last page, every older one too.
  const musings = (from: string) => (opts.category ? Promise.resolve([]) : musingsBetween(before, from || floor));

  // The PAGE_SIZE-th moment decides which month the page ends in; then take that whole month.
  const nth = await env.DB.prepare(`SELECT taken_at FROM moments ${where('')} ORDER BY taken_at DESC LIMIT 1 OFFSET ?`)
    .bind(before, ...args(), PAGE_SIZE - 1).first<{ taken_at: string }>();
  const oldestAll = nth ? null : await env.DB.prepare(`SELECT min(taken_at) AS t FROM moments ${where('')}`).bind(before, ...args()).first<{ t: string | null }>();
  const boundaryFrom = nth?.taken_at ?? oldestAll?.t;
  if (!boundaryFrom) return { entries: withMusings([], await musings('')), older: null };
  const boundary = monthStart(boundaryFrom);

  const { results: page } = await env.DB.prepare(`SELECT ${MOMENT_COLUMNS} FROM ${PUBLIC} ${where('AND taken_at >= ?')} ORDER BY taken_at DESC`)
    .bind(before, ...args(boundary)).all<Row>();
  const setIds = [...new Set(page.map((m) => m.set_id).filter((x): x is string => !!x))];
  const [members, sets, more] = await Promise.all([
    setIds.length
      ? env.DB.prepare(`SELECT ${MOMENT_COLUMNS} FROM ${PUBLIC} WHERE set_id IN (${setIds.map(() => '?').join(',')})`).bind(...setIds).all<Row>().then((r) => r.results)
      : Promise.resolve([] as Row[]),
    setIds.length
      ? env.DB.prepare(`SELECT id, title, caption, cover_id, route_km, route_secs, route_climb_m FROM sets WHERE id IN (${setIds.map(() => '?').join(',')})`).bind(...setIds).all<SetInfo>().then((r) => r.results)
      : Promise.resolve([] as SetInfo[]),
    env.DB.prepare(`SELECT 1 FROM moments ${where('')} LIMIT 1`).bind(boundary, ...args()).first(),
  ]);
  const entries = assemblePage(withCategories(page), withCategories(members), sets, before, yearEnd);
  return { entries: withMusings(entries, await musings(more ? boundary : '')), older: more ? boundary : null };
}

/** Years that have moments or musings (for the jump row), newest first. */
export async function yearIndex(category?: string): Promise<string[]> {
  const musingYears = "SELECT DISTINCT substr(written_at, 1, 4) AS y FROM musings WHERE published = 1";
  const sql = category === MUSINGS ? `${musingYears} ORDER BY y DESC`
    : category ? `SELECT DISTINCT substr(taken_at, 1, 4) AS y FROM moments WHERE ${CATEGORY_FILTER} ORDER BY y DESC`
    : `SELECT substr(taken_at, 1, 4) AS y FROM moments UNION ${musingYears} ORDER BY y DESC`;
  const { results } = await env.DB.prepare(sql).bind(...(category && category !== MUSINGS ? [category, category] : [])).all<{ y: string }>();
  return results.map((r) => r.y);
}

/** Moments by id, as viewers see them (for photos placed in a musing). */
export async function momentsByIds(ids: string[]): Promise<MomentView[]> {
  if (!ids.length) return [];
  const { results } = await env.DB.prepare(`SELECT ${MOMENT_COLUMNS} FROM ${PUBLIC} WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<Row>();
  return withCategories(results);
}

// ---- Map ----

/**
 * A place on the map: a ~100 m spot (positions rounded to 3 decimals) where photos were taken, so
 * photos from the same beach or restaurant share a pin. Pinned at their average position and named
 * after their most common place name.
 */
export interface Place { spot_lat: number; spot_lng: number; lat: number; lng: number; n: number; name: string | null; latest: string; zoned: number }

// The spot key is computed by SQLite's round() everywhere (here and in MOMENT_COLUMNS), so it always
// matches; compare with a hair of tolerance rather than exact floats. Written this way so SQLite uses
// the moments_spot index (migration 0019) instead of reading every moment.
const SPOT = 'display_lat IS NOT NULL AND round(display_lat, 3) BETWEEN ?1 - 1e-9 AND ?1 + 1e-9 AND round(display_lng, 3) BETWEEN ?2 - 1e-9 AND ?2 + 1e-9';

export async function listPlaces(): Promise<Place[]> {
  const { results } = await env.DB.prepare(
    // One pass over the view: a correlated subquery per row here read n² rows (42k per map load at
    // 270 moments) and used up D1's free 5M daily reads.
    `WITH pts AS (SELECT round(display_lat, 3) AS a, round(display_lng, 3) AS b, display_lat, display_lng, taken_at, zoned, place_name
                    FROM moments_public WHERE display_lat IS NOT NULL),
          named AS (SELECT a, b, place_name, row_number() OVER (PARTITION BY a, b ORDER BY count(*) DESC, place_name) AS r
                      FROM pts WHERE place_name IS NOT NULL GROUP BY a, b, place_name)
     SELECT p.a AS spot_lat, p.b AS spot_lng, round(avg(p.display_lat), 5) AS lat, round(avg(p.display_lng), 5) AS lng,
            count(*) AS n, max(p.taken_at) AS latest, max(p.zoned) AS zoned, n2.place_name AS name
       FROM pts p LEFT JOIN named n2 ON n2.a = p.a AND n2.b = p.b AND n2.r = 1
      GROUP BY p.a, p.b`,
  ).all<Place>();
  return results;
}

/** Moments at one spot, newest first, with the titles of any sets they're in. */
export async function placeMoments(spotLat: number, spotLng: number) {
  const { results } = await env.DB.prepare(`SELECT ${MOMENT_COLUMNS} FROM ${PUBLIC} WHERE ${SPOT} ORDER BY taken_at DESC LIMIT 300`)
    .bind(spotLat, spotLng).all<Row>();
  const moments = withCategories(results);
  const setIds = [...new Set(moments.map((m) => m.set_id).filter((x): x is string => !!x))];
  const sets = setIds.length
    ? (await env.DB.prepare(`SELECT id, title FROM sets WHERE id IN (${setIds.map(() => '?').join(',')})`).bind(...setIds).all<{ id: string; title: string }>()).results
    : [];
  return { moments, sets };
}

/** Where to look a spot up on OpenStreetMap/Wikipedia: its shown position (a zone's suburb centre, never the address). */
export async function spotLookupPoint(spotLat: number, spotLng: number): Promise<{ lat: number; lng: number } | null> {
  const r = await env.DB.prepare(`SELECT avg(display_lat) AS lat, avg(display_lng) AS lng FROM moments WHERE ${SPOT}`)
    .bind(spotLat, spotLng).first<{ lat: number | null; lng: number | null }>();
  return r?.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null;
}

/**
 * Where a post without GPS probably is, to choose between places sharing its typed name: a located
 * moment with the same place name, else one in the same set, else the located moment nearest in time.
 * Only real GPS counts, so one bad lookup can't pull later ones after it.
 */
export async function positionHint(o: { place: string; setId?: string | null; takenAt?: string | null; excludeId?: string }): Promise<{ lat: number; lng: number } | null> {
  return env.DB.prepare(
    `SELECT lat, lng FROM moments WHERE lat IS NOT NULL AND geocoded = 0 AND id != ?
     ORDER BY (place_name = ?) DESC, (set_id IS NOT NULL AND set_id = ?) DESC,
              abs(julianday(taken_at) - julianday(coalesce(?, 'now'))) LIMIT 1`,
  ).bind(o.excludeId ?? '', o.place, o.setId ?? null, o.takenAt ?? null).first<{ lat: number; lng: number }>();
}
