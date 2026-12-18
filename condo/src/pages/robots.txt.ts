import type { APIRoute } from "astro";
export const GET: APIRoute = ({ site }) => new Response(import.meta.env.PUBLIC_ALLOW_INDEXING === "true"
  ? "User-agent: *\nAllow: /\nSitemap: " + new URL("sitemap-index.xml", site) + "\n"
  : "User-agent: *\nDisallow: /\n", {headers:{"content-type":"text/plain"}});
