-- Map spot lookups (place.json, /map/go) filter on the ~100 m spot key round(display, 3); index it so
-- they read one spot's photos instead of the whole table. Queries must use the same expressions and
-- `display_lat IS NOT NULL` for SQLite to pick this partial index.
CREATE INDEX moments_spot ON moments (round(display_lat, 3), round(display_lng, 3)) WHERE display_lat IS NOT NULL;

-- A counter bumped by every successful write (middleware); viewer data cached at the edge is keyed by
-- it (src/lib/cache.ts), so a change shows at once and an unchanged site costs one row read per view.
CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
INSERT INTO meta (key, value) VALUES ('data_version', 1);
