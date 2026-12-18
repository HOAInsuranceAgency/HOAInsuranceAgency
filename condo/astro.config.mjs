import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import { reviewedStateSlugs } from './src/data/states';

export default defineConfig({
  site: 'https://www.protectmycondo.com',
  output: 'static',
  trailingSlash: 'always',
  integrations: [
    react(),
    sitemap({
      filter(url) {
        const path = new URL(url).pathname;
        const state = path.match(/^\/condo-insurance-([a-z-]+)\/$/);
        if (state) return Array.from(reviewedStateSlugs).includes(state[1]);
        return !/^\/(privacy|terms|about|quote|404)(\/|$)/.test(path);
      }
    })
  ],
});
