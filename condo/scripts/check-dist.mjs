import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const origin = "https://www.protectmycondo.com";
const publicPaths = ["/", "/about/", "/master-policy-review/", "/property-managers/", "/unit-owners/"];
const paths = [...publicPaths, "/privacy/", "/terms/", "/404.html"];

export function checkDist(dir, { indexing, api } = {}) {
  const read = path => readFileSync(join(dir, path), "utf8");
  const fileName = path => path.endsWith("/") ? path + "index.html" : path;
  const sitemap = read("sitemap-0.xml");
  assert.ok(read("sitemap-index.xml").includes(origin + "/sitemap-0.xml"));
  assert.ok(read("robots.txt").includes(indexing ? "Allow: /\nSitemap: " + origin + "/sitemap-index.xml" : "Disallow: /"));
  const titles = new Set();
  for (const path of paths) {
    const html = read(fileName(path));
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    assert.ok(title && !titles.has(title), "Missing or duplicate title on " + path);
    titles.add(title);
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1, "Heading on " + path);
    assert.equal(html.includes('content="noindex, nofollow"'), !indexing || !publicPaths.includes(path), "Indexing on " + path);
    assert.equal(sitemap.includes("<loc>" + origin + path + "</loc>"), publicPaths.includes(path));
    if (path !== "/404.html") assert.ok(html.includes('rel="canonical" href="' + origin + path + '"'), "Canonical on " + path);
    for (const [,ref] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      const url = new URL(ref, origin + path);
      if (url.origin !== origin) continue;
      const target = fileName(url.pathname);
      assert.ok(existsSync(join(dir,target)), "Missing " + target + " linked from " + path);
      if (url.hash) assert.ok(read(target).includes('id="' + url.hash.slice(1) + '"'), "Broken fragment " + ref);
    }
  }
  assert.ok(read("master-policy-review/index.html").includes('data-audience="board"'));
  const owners = read("unit-owners/index.html");
  assert.ok(owners.includes('href="tel:') && !owners.includes("<form"), "Owner reviews are by phone");
  if (api) {
    const bundle = readdirSync(dir, {recursive:true}).filter(file => /\.(?:js|html)$/.test(file)).map(read).join("\n");
    assert.ok(bundle.includes(api.url) && bundle.includes(api.key), "Missing selected CRM configuration");
    const urls = new Set(bundle.match(/https:\/\/[\w-]+\.appsync-api\.[\w-]+\.amazonaws\.com\/graphql/g));
    assert.deepEqual([...urls], [api.url], "Unexpected second CRM environment");
  }
  console.log("Verified links, forms, headings, indexing and site metadata on all eight pages.");
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkDist("dist", { indexing: process.env.PUBLIC_ALLOW_INDEXING === "true" });
}
