# Deployment, container packaging, and CI

## Supported runtime and deployment shape

- **Node.js 24** (tested on `24.18.0`) is the supported runtime for this repository. Backend-only code may work on older Node versions, but the current frontend toolchain requires Node `^22.12` or `^24` (Vitest requires `^22.12 || ^24 || >=26`).
- The supplied **Dockerfile** builds a multi-stage image:
  1. installs `web/` dependencies and runs the Vite production build;
  2. installs production backend dependencies;
  3. serves the Express API, legacy dashboard at `/`, and built Vue app at `/app/`.
- The container listens on **`PORT=3000`** by default. Compose maps host **`8084`** to container **`3000`** (`8084:3000`). The MySQL Compose service maps host **`3307`** to container **`3306`**.
- The image has a `HEALTHCHECK` against `/health`. `docker compose up` waits for the MySQL healthcheck before starting the app. Compose injects `DB_HOST=db`/`DB_PORT=3306`; real process environment variables take precedence over local `.env` values.

## Local clean setup (web/API)

```bash
npm ci
npm ci --prefix web
npm run web:build
cp .env.example .env
# Edit .env: set PORTAL_SECRET and the provider/GitHub settings needed for your scenario.
docker compose up -d --build
```

Verify:

```bash
curl -fsS http://127.0.0.1:8084/health
# Expect ok=true and db.mode="mysql" when using the Compose MySQL service.
curl -fsS -H "x-portal-key: $PORTAL_SECRET" http://127.0.0.1:8084/api/phases
```

Open `http://127.0.0.1:8084/app/` for the private operator workspace and `/` for the legacy dashboard. The public site/demo is now a separate static artifact (`web/dist-public`, built with `npm run web:public:build` and deployed separately; see [`docs/public-site-deployment.md`](../public-site-deployment.md)); old `/app/demo` and other former public paths redirect to the gated operator workspace.

For non-Compose local runs (`npm start`), configure MySQL in `.env` and use `DB_HOST=127.0.0.1`, `DB_PORT=3307` with the Compose `db` service alone (`docker compose up -d db`).

## Container scope warning

A healthy container only proves the **web/API packaging** is serving routes. It does **not** prove worker readiness. The image intentionally does not install Claude Code, Codex, or OpenCode CLIs, git credentials, provider keys, or a verification sandbox. A live worker deployment still requires:

- a dedicated worker account/container with isolated home/workspace roots;
- pinned runner CLI versions and explicit provider configuration;
- the tested worker boundary: on Linux, `AGENT_SANDBOX_BACKEND=linux-container` with a locally present pinned image containing Node/npm and the selected runner CLI (see [`runner-setup.md`](./runner-setup.md)); on macOS, `sandbox-exec`. Windows is not a supported live worker verification boundary. The app image above intentionally does not include Docker, runner CLIs, provider keys, or that worker boundary;
- `npm run agent:preflight` and `npm run agent:isolation-check` passing in the actual worker environment; on Linux the boundary can also be exercised with `npm run test:linux-sandbox` against a locally present Node/npm image.

## Automated tests and CI

Local test commands:

```bash
npm test                    # backend unit/regression suite (fake CLIs, intercepted HTTP, in-memory DB)
npm run test:mysql          # real MySQL 8 integration suite using a disposable Docker container
npm run web:type-check
npm run web:test
npm run web:build
npm run web:test:e2e        # requires npx --prefix web playwright install chromium once
npm run test:all            # backend + web type-check + component tests + build + browser tests
```

`npm run test:mysql`:

- starts a disposable `mysql:8.0` container on a random local port with a uniquely named `jules_supervisor_it_<suffix>` database and removes the container afterward;
- sets `DB_INTEGRATION_TEST=true`, which disables the in-memory DB and refuses the automatic ECONNREFUSED mock fallback;
- fails immediately if the real MySQL 8 connection/database/version assertions do not pass;
- refuses database names that do not start with `jules_supervisor_it_`;
- supports `npm run test:mysql -- --external` when `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, and a disposable `DB_NAME` are provided (used by CI's MySQL service).

GitHub Actions workflow: [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)

- **backend**: Node 24, `npm ci`, `npm ci --prefix web`, backend tests, frontend type-check/component tests/build, Playwright Chromium install, browser tests, failure-artifact upload with minimal permissions and no real provider keys.
- **mysql-integration**: disposable MySQL 8 service; runs the real persistence integration suite with `--external`.
- **packaging**: builds the Docker image, runs the container with `USE_MOCK_DB=true`, verifies `/health`, `/app/`, and `/app/demo`, then removes the container.

## Validation performed for M4 in this pass

Recorded on 2026-12-22 on Windows with Docker Desktop available:

- `npm run test:mysql`: **5 tests, 5 pass, 0 fail** against a disposable `mysql:8.0` container; verified real MySQL 8 mode, schema initialization/reinitialization, legacy-row preservation, run/event/check/approval persistence, and conditional claim contention.
- `docker build`: **passed** (Node 24 multi-stage image with built Vue assets).
- Standalone container smoke (`USE_MOCK_DB=true`): `/health` returned `ok=true, mode=mock`; `/app/` and `/app/demo` returned HTTP 200.
- `docker compose config --quiet`: **passed**.
- Compose smoke with a temporary local `.env` (removed afterward) and `COMPOSE_PROJECT_NAME=jules-supervisor-smoke`: `docker compose up -d --build` started MySQL healthy + app; `/health` returned `ok=true, mode=mysql`; `/app/` returned 200; authenticated `GET /api/phases` with `x-portal-key` returned 200; `docker compose down -v` removed containers, network, and disposable volume.

These checks validate local packaging and real MySQL persistence; they do not prove live worker execution or deployment readiness on another host.
