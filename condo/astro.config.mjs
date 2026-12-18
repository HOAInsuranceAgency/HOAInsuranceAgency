import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://www.protectmycondo.com',
  output: 'static',
  trailingSlash: 'always',
  integrations: [sitemap({filter: url => !/\/(privacy|terms)\/$/.test(url)})],
});
