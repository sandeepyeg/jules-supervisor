# Public site build and deployment handoff

Status: local build and browser checks are implemented; **no public deployment has been performed**. Host/domain, final repository visibility and licence selection remain owner decisions.

## Artifact

Build the standalone public site from the repository root:

```bash
npm ci
npm ci --prefix web
npm run web:public:build
```

Output is `web/dist-public/`: `index.html`, hashed CSS and hashed JS. It has no backend, database, provider key or operator API credentials. Deploy **only** `web/dist-public/`; never deploy the repository root, `.env`, `server.js`, worker artifacts, recordings or the private `web/dist/` build as part of the public site.

Local preview (serves both root and a representative `/agent-supervisor/` subpath for smoke checks):

```bash
npm run web:public:preview
# http://127.0.0.1:4174/ and http://127.0.0.1:4174/agent-supervisor/
```

## Routing and base path strategy

- Router paths are `/`, `/demo/`, `/docs/` and a not-found fallback, implemented with Vue Router hash history for static hosting without server rewrite rules. In the browser these appear as `/#/`, `/#/demo/`, `/#/docs/` and `/#/unknown`.
- Vite uses relative asset URLs by default (`base: './'`), so the same artifact works at a domain root or a repository subpath such as `/agent-supervisor/` when mounted there. To build with an explicit absolute base instead, set `PUBLIC_BASE_PATH` (for example `PUBLIC_BASE_PATH=/agent-supervisor/ npm run web:public:build`).
- Because routing is in the hash, direct links and reloads stay at `index.html`; no SPA rewrite rule is required. A host may still apply standard caching/security headers and should not expose directory listings.
- The public shell links only to public pages, the tracked GitHub self-hosting guide and detailed docs. It never imports `src/api.ts`, `src/session.ts`, private views or the operator bootstrap.

## Required validation before publishing

```bash
npm run web:type-check
npm run web:test
npm run web:public:build
npm run web:test:e2e:public
```

The public E2E suite runs at desktop 1280px, mobile 390px and mobile 320px and checks:

- `PUB-01`–`PUB-05`: honest public copy/nav, zero `/api/*` or external requests from public/demo actions, state rules, candidate-change invalidation, escaped HTML-like text, binary/empty/long diff handling and no fake external PR links.
- `PUB-06`: direct hash routes, reload, back/forward, not-found, root and `/agent-supervisor/` subpath asset resolution.
- `PUB-07`: public source import boundary plus built-bundle scan for operator API/session/private markers.
- `PUB-08`/`PUB-09` (automated portion): no page-wide overflow at 320/390/desktop; keyboard focus/skip links/tab navigation and reset/exit paths.

Screenshots and command results are recorded in [`docs/design/implementation-evidence.md`](../design/implementation-evidence.md). Automated checks do **not** replace manual screen-reader/zoom spot checks (`PUB-10`) or a clean-environment self-hosting trial (`PUB-11`); those remain open until performed and recorded.

## Deployment smoke (`PUB-14`, after authorization)

After a host and domain are chosen, upload only `web/dist-public/`, then verify over HTTPS:

1. `/` renders the public home with `How it works`, `Demo`, `Docs` and `Self-host on GitHub`.
2. Direct links/reloads work at `/#/demo/`, `/#/docs/`, an unknown hash route, and the configured subpath if used.
3. Browser network tools show no `/api/*` requests, no operator sign-in form/private navigation, and no provider/GitHub calls from demo approval/publication/reset.
4. Self-host/docs links resolve to the published repository and tracked guide paths.
5. Record the tested commit, URL/base path, browser/viewport, results and any limitations. Do not claim live M5 or verified production readiness from the static-site smoke.

## Open owner decisions

- Static host, custom domain and HTTPS configuration.
- Repository visibility and whether to publish the `#self-hosting` README/docs links.
- Licence selection; no licence file or visibility change is included in this implementation.
- Any future analytics/telemetry (currently none) and public support channel.
