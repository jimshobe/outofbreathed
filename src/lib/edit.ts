import { env } from 'cloudflare:workers';
import { ISO_LOCAL, UploadError } from './ingest';
import { parseCategories, type Category } from './categories';
import { geocodePlace } from './geo';
import { displayFor } from './zone-math';
import { zoneAreas } from './zones';
import { positionHint } from './moments';

export interface MomentEdit {
  caption?: string | null;
  categories?: string[];
  place_name?: string | null;
  taken_at?: string;
  /** Move into a set, or null to take it out of its set. */
  set_id?: string | null;
}

export async function updateMoment(id: string, e: MomentEdit): Promise<boolean> {
  const row = await env.DB.prepare('SELECT lat, geocoded, place_name, set_id, taken_at FROM moments WHERE id = ?').bind(id).first<{ lat: number | null; geocoded: number; place_name: string | null; set_id: string | null; taken_at: string }>();
  if (!row) return false;

  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v); };

  if (e.caption !== undefined) set('caption', e.caption?.trim() || null);
  if (e.place_name !== undefined) {
    const place = e.place_name?.trim() || null;
    set('place_name', place);
    // A post without GPS (YouTube, stripped photo) gets its map position from the typed place.
    // Renaming it looks the position up again. Posts with GPS keep their real position; the typed
    // name only relabels them.
    if (place && (row.lat == null || (row.geocoded && place !== row.place_name))) {
      const hit = await geocodePlace(place, await positionHint({ place, setId: e.set_id ?? row.set_id, takenAt: e.taken_at ?? row.taken_at, excludeId: id }));
      if (hit) {
        const g = displayFor(hit.lat, hit.lng, await zoneAreas());
        set('lat', hit.lat); set('lng', hit.lng); set('display_lat', g.display_lat); set('display_lng', g.display_lng); set('zone_id', g.zone_id); set('geocoded', 1);
      }
    }
  }
  if (e.taken_at !== undefined) {
    if (!ISO_LOCAL.test(e.taken_at)) throw new UploadError('taken_at must be ISO 8601, e.g. 2026-10-10T09:12:00+10:00');
    set('taken_at', e.taken_at);
  }
  if (e.set_id !== undefined) {
    if (e.set_id && !(await env.DB.prepare('SELECT 1 FROM sets WHERE id = ?').bind(e.set_id).first())) throw new UploadError('that set no longer exists');
    set('set_id', e.set_id || null);
    if ((e.set_id || null) !== row.set_id) set('set_pos', null); // joins its new set after the photos already placed
  }
  let newCategories: Category[] | undefined;
  if (e.categories !== undefined) {
    try {
      newCategories = parseCategories(e.categories);
    } catch (err) {
      throw new UploadError((err as Error).message);
    }
    set('category', newCategories[0] ?? null);
  }
  const statements = sets.length ? [env.DB.prepare(`UPDATE moments SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id)] : [];
  if (newCategories) {
    statements.push(env.DB.prepare('DELETE FROM moment_categories WHERE moment_id = ?').bind(id));
    for (const c of newCategories) statements.push(env.DB.prepare('INSERT INTO moment_categories (moment_id, category) VALUES (?, ?)').bind(id, c));
  }
  if (statements.length) await env.DB.batch(statements);
  return true;
}

export async function deleteMoment(id: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT media_key, thumb_key FROM moments WHERE id = ?').bind(id).first<{ media_key: string | null; thumb_key: string | null }>();
  if (!row) return false;
  await env.DB.batch([
    env.DB.prepare('UPDATE sets SET cover_id = NULL WHERE cover_id = ?').bind(id),
    env.DB.prepare('DELETE FROM moment_categories WHERE moment_id = ?').bind(id),
    env.DB.prepare('DELETE FROM comments WHERE moment_id = ?').bind(id),
    env.DB.prepare('DELETE FROM moments WHERE id = ?').bind(id),
  ]);
  const keys = [row.media_key, row.thumb_key].filter((k): k is string => !!k);
  if (keys.length) await env.MEDIA.delete(keys);
  return true;
}
