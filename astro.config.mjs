// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// Pages read live data, so render on demand.
export default defineConfig({
  output: 'server',
  adapter: cloudflare(),
  // src/middleware.ts refuses cross-site writes itself (any content type), except the email unsubscribe
  // link, which mail providers POST from their own servers. Astro's form-only check would block that.
  security: { checkOrigin: false },
});
