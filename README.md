# HOA Insurance Agency

HOA Insurance Agency operates [ProtectMyHOA](https://www.protectmyhoa.com/) and [ProtectMyCondo](https://www.protectmycondo.com/) with one CRM.

| App | Path | Stack | Amplify app |
| --- | --- | --- | --- |
| ProtectMyHOA | [`web/`](web) | Astro (static) + React islands | Web (no backend) |
| ProtectMyCondo | [`condo/`](condo) | Astro (static) | ProtectMyCondo (static hosting) |
| CRM | [`crm/`](crm) | Vite + React SPA, Amplify Gen 2 (Cognito, AppSync/DynamoDB, S3, Lambda/Textract) | CRM (full-stack) |

The original website and CRM deploy as separate AWS Amplify apps using the
monorepo build spec in [`amplify.yml`](amplify.yml). Each of those two apps sets
`AMPLIFY_MONOREPO_APP_ROOT` to `web` or `crm`. ProtectMyCondo has its own
[staging and production release command](condo/README.md). A push to GitHub
does not publish this third app. Both websites use [shared CRM intake and
website brand tracking](docs/LEAD-SOURCES-AND-REPORTS.md).

## Branches

- `main` — production
- `staging` — pre-production. Verify changes in staging before production.
  See the deployment contracts for the retained CRM and website branch names.

## Development

```sh
# Marketing site
npm ci --prefix web && npm --prefix web run dev

# Condo site
npm ci --prefix condo && npm --prefix condo run dev

# CRM (frontend + a personal cloud sandbox backend)
cd crm && npm install
npx ampx sandbox        # deploys an isolated dev backend, writes amplify_outputs.json
npm run dev             # in a second terminal
```

See [`crm/README.md`](crm/README.md) for CRM architecture and data model notes.

## Repository verification

Use Node 22.12 or later in the Node 22 series. Install each app's locked dependencies
with `npm ci --prefix crm`, `npm ci --prefix web` and `npm ci --prefix condo`. Run `npm run verify` from the repository root before
opening a PR. The same command runs on every PR to `main` or `staging` and on
pushes to those branches, with read-only repository permissions and no secrets.

Verification includes CRM tests and production build, backend typechecking and
offline synthesis for the retained main and staging contracts, tests and builds
for both sites, SEO and internal link checks, and architecture checks. It stops
at the first failure. It never deploys, signs in, sends mail, or calls payment APIs;
build monitoring uploads and ambient deployment credentials are removed from its
child-process environment.

The verifier uses one command plan and one cancellation-safe runner for local,
CI, and audit checks. CRM validation preserves existing generated configuration
and build output, removes only its own temporary fixture/bundle, and stops its
owned descendant process group before restoring files. The CRM `verify:offline`
alias delegates to this same root plan. Never deploy its temporary build output.

Scoped commands are `verify:crm`, `verify:web`, `verify:condo`,
`verify:backend` and `verify:architecture`. Install all three apps for shared tooling.
See [maintained code boundaries](docs/CODE-BOUNDARIES.md).

Sentry monitors browser and backend errors through a separate HOA organization.
See [configuration, privacy, and verification](docs/SENTRY.md).

## Marketing articles

The marketing site owns a native Astro collection at `web/src/content/articles/`.
It starts empty; no demonstration insurance articles are published. `/blog/`
uses the existing site layout and links to current coverage and contact pages.
Published article routes are `/blog/<slug>/`, including the canonical trailing slash.

Add one flat `<slug>.md` file with strict frontmatter matching
`web/src/lib/article-schema.ts`: slug, title, description, topic, tags, an ISO
`publishedAt` timestamp with a timezone, `draft`, image metadata, and supporting
sources. `draft` defaults to `true`. An optional `updatedAt` records a real
revision and must not precede publication. The byline is the agency; this does
not grant permission to claim individual authorship or qualifications.

Public articles require 1,000–2,000 body words. Use level-two or deeper headings
and ordinary Markdown prose with HTTPS citations and site-relative internal
links. Raw HTML, executable components/imports/exports, inline images, and unsafe
link protocols fail the build. Put each image under
`web/public/images/blog/<slug>/`; provide accurate dimensions, alternative text,
visible credit and documented provenance/reuse rights. Image dimensions and
local file existence are checked. Research, professional review and permission
checks remain editorial responsibilities; schema validation cannot verify claims.

Draft and future-dated entries have no generated route, listing link or sitemap
entry. Publication needs a new build when due. The production-only blog workflows
draft articles in pull requests targeting `main`, support reviewer title/photo
commands, and request a marketing-site rebuild at the scheduled publication time.
This article-content workflow is an exception to the staging-first application
change process above; application changes still go through staging. See the
[editorial guide](docs/BLOG-EDITORIAL-GUIDE.md) for review, configuration and
publishing steps. Draft creation still requires a human review and merge; the
automation does not merge pull requests.
A production build fails on malformed content. During local development,
Markdown and article-image changes enter one serialized validation queue. A
failed reload clears the article store and logs the error; fixing an image
triggers revalidation without requiring another Markdown edit. The safety
checks use the already locked Satteri 0.10.5 parser directly to inspect syntax
nodes and HTML attributes while preserving ordinary prose and blockquotes.

Run `npm run articles:test`, `npm run articles:build-test`, `npm run typecheck`
and `npm run build` from `web/`. The build tests copy the site to a temporary
directory and use synthetic content there, without publishing fixture articles
or calling a backend. Review `npm run seo:check` against the checked-in SEO
baseline. Keep the staging-first deployment and CRM intake-contract gate above.
