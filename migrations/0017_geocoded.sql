-- Marks moments whose position was looked up from their typed place name (no GPS), so renaming the
-- place looks it up again. Backfill: Nominatim positions have at most 7 decimals; GPS from EXIF
-- (degrees + minutes/60 + seconds/3600) almost never does.
ALTER TABLE moments ADD COLUMN geocoded INTEGER NOT NULL DEFAULT 0;
UPDATE moments SET geocoded = 1
WHERE lat IS NOT NULL AND (source = 'youtube' OR (lat = round(lat, 7) AND lng = round(lng, 7)));
