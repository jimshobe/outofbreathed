// Viewer data that's the same for everyone (timeline pages, years, map pins, spot contents) is kept in
// Cloudflare's edge cache, keyed by `meta.data_version`. Middleware bumps the version after every
// successful write, so old entries are simply never asked for again and expire on their own. A view of
// an unchanged site costs one D1 row read (the version), whatever the library's size.
// The Cache API only works on a custom domain; elsewhere (workers.dev) every call just runs `load`.
import { env } from 'cloudflare:workers';

const CACHE_SECONDS = 7 * 24 * 3600;

/** The current data version, read at most once per request. */
export function dataVersion(locals: App.Locals): Promise<number> {
  locals.dataVersion ??= env.DB.prepare(`SELECT value FROM meta WHERE key = 'data_version'`)
    .first<number>('value').then((v) => v ?? 0);
  return locals.dataVersion;
}

/** Marks all cached viewer data stale. */
export async function bumpDataVersion(): Promise<void> {
  await env.DB.prepare(`UPDATE meta SET value = value + 1 WHERE key = 'data_version'`).run();
}

/** `load()`'s result (JSON-serialisable) from the edge cache for the current data version, else loaded and stored. */
export async function cached<T>(locals: App.Locals, key: string, load: () => Promise<T>): Promise<T> {
  const v = await dataVersion(locals);
  const req = new Request(`https://cache.outofbreathed.internal/data/${v}/${encodeURIComponent(key)}`);
  const cache = (caches as unknown as { default: Cache }).default;
  const hit = await cache.match(req).catch(() => undefined);
  if (hit) return hit.json() as Promise<T>;
  const value = await load();
  await cache.put(req, Response.json(value, { headers: { 'Cache-Control': `public, max-age=${CACHE_SECONDS}` } })).catch(() => {});
  return value;
}
