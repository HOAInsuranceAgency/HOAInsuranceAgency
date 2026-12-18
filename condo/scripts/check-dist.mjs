import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const origin = "https://www.protectmycondo.com";
const publicPaths = [
  "/", "/about-us/", "/board-resources/", "/blog/", "/carriers/", "/condo-insurance/",
  "/contact/", "/master-policy-review/", "/property-managers/", "/team/", "/unit-owners/",
  "/what-we-do/", "/why-choose-us/",
];
const excluded = ["/about/", "/privacy/", "/terms/", "/404.html", "/quote/", "/quote/condo/"];

export function checkDist(dir, { indexing, api, insights = false } = {}) {
  const read = path => readFileSync(join(dir, path), "utf8");
  const fileName = path => path.endsWith("/") ? path + "index.html" : path;
  const files = readdirSync(dir, { recursive: true });
  const paths = files.filter(name => name.endsWith(".html")).map(name => "/" + name.replace(/index\.html$/, ""));
  for (const path of [...publicPaths, ...excluded]) assert.ok(paths.includes(path), "Missing page " + path);
  const guides = paths.filter(path => /^\/condo-insurance-[a-z-]+\/$/.test(path));
  assert.equal(guides.length, 51, "Expected all 50 states plus DC");
  const sitemap = new Set([...read("sitemap-0.xml").matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]));
  assert.ok(read("sitemap-index.xml").includes(origin + "/sitemap-0.xml"));
  assert.ok(read("robots.txt").includes(indexing ? "Allow: /\nSitemap: " + origin + "/sitemap-index.xml" : "Disallow: /"));
  // No third-party script in the HTML. Only a production build may ship the
  // opt-in loader, and only for the separate ProtectMyCondo project.
  const scripts = files.filter(name => name.endsWith(".js")).map(read).join("\n");
  const tags = [...scripts.matchAll(/www\.clarity\.ms\/tag\/([a-z0-9]+)/g)].map(m => m[1]);
  assert.deepEqual(tags, insights ? ["zv5wbob26i"] : [], "Unexpected Clarity project or environment");
  assert.ok(!insights || indexing, "Session replay on a non-production build");
  const marketing = ["/", "/about-us/", "/carriers/", "/condo-insurance/", "/team/", "/unit-owners/",
    "/what-we-do/", "/why-choose-us/", ...guides];
  const titles = new Set();
  for (const path of paths) {
    const html = read(fileName(path));
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    assert.ok(title && !titles.has(title), "Missing or duplicate title on " + path);
    titles.add(title);
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1, "Heading on " + path);
    const listed = sitemap.has(origin + path);
    if (!guides.includes(path)) assert.equal(listed, publicPaths.includes(path), "Sitemap entry on " + path);
    assert.equal(html.includes('content="noindex, nofollow"'), !indexing || !listed, "Indexing on " + path);
    const canonical = path === "/about/" ? "/about-us/" : path;
    if (path !== "/404.html") assert.ok(html.includes('rel="canonical" href="' + origin + canonical + '"'), "Canonical on " + path);
    assert.ok(html.includes('/logo.svg') && !html.includes('/logo.png'), "Brand on " + path);
    assert.ok(!/googletagmanager|clarity\.ms|fonts\.googleapis/.test(html), "Unexpected third-party scripts or styles on " + path);
    const selected = insights && marketing.includes(path);
    assert.equal(html.includes("data-session-page="), selected, "Session replay page policy on " + path);
    if (selected) {
      assert.ok(html.includes('data-session-page="' + path + '" data-clarity-mask="true"'), "Mask page " + path);
      for (const attribute of ["data-session-allow", "data-session-decline", "data-session-preferences"]) {
        assert.ok(html.includes(attribute), "Missing consent control on " + path);
      }
    }
    for (const [,ref] of html.matchAll(/\s(?:href|src|data-src|poster|action)="([^"]+)"/g)) {
      const url = new URL(ref, origin + path);
      if (url.origin !== origin) continue;
      const target = fileName(url.pathname);
      assert.ok(existsSync(join(dir,target)), "Missing " + target + " linked from " + path);
      if (url.hash) assert.ok(read(target).includes('id="' + url.hash.slice(1) + '"'), "Broken fragment " + ref + " on " + path);
    }
  }
  for (const url of sitemap) assert.ok(paths.includes(url.slice(origin.length)), "Missing sitemap page " + url);
  const home = read("index.html");
  for (const guide of guides) assert.ok(home.includes('href="' + guide + '"'), "Missing map link " + guide);
  assert.ok(home.includes('id="hero-address"') && home.includes('action="/quote/"'));
  assert.ok(read("master-policy-review/index.html").includes('data-audience="board"'));
  const owners = read("unit-owners/index.html");
  assert.ok(owners.includes('href="tel:') && !owners.includes("<form"), "Owner reviews are by phone");
  if (api) {
    const bundle = files.filter(file => /\.(?:js|html)$/.test(file)).map(read).join("\n");
    assert.ok(bundle.includes(api.url) && bundle.includes(api.key), "Missing selected CRM configuration");
    const urls = new Set(bundle.match(/https:\/\/[\w-]+\.appsync-api\.[\w-]+\.amazonaws\.com\/graphql/g));
    assert.deepEqual([...urls], [api.url], "Unexpected second CRM environment");
  }
  console.log("Verified links, assets, forms, headings, indexing and metadata on " + paths.length + " pages.");
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkDist("dist", { indexing: process.env.PUBLIC_ALLOW_INDEXING === "true",
    insights: process.env.PUBLIC_PMC_CLARITY === "true" });
}
