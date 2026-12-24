declare namespace App {
  interface Locals {
    /** Who is viewing: nobody (signed out), a signed-in Google user, or the owner. */
    viewer: { uid?: string; email?: string; name?: string; avatar?: string | null; isOwner: boolean };
    /** Place link overrides, loaded on first use (src/lib/place-links.ts). */
    placeLinks?: Promise<Map<string, import('./lib/maps-link').LinkOverride>>;
    /** meta.data_version, read on first use (src/lib/cache.ts). */
    dataVersion?: Promise<number>;
  }
}
