# HopStats

HopStats is an open-source, self-hosted Untappd analytics and beer inventory browser.
M7 provides local username/password authentication, persistent SQLite sessions, safe repeatable imports, dashboard
metrics, read-only inventory browsing, authenticated hierarchical storage location management, and check-in analytics.

> **Development note:** This project is vibecoded.

## Stack and requirements

Python 3.12+, FastAPI, SQLAlchemy 2, Alembic, SQLite, React, TypeScript, Vite, Tailwind, and Docker.
For local development install Python, Node.js 20+, and npm.

## Development

```bash
python3.12 -m venv .venv && . .venv/bin/activate
pip install -e '.[dev]'
cd frontend && npm install && cd ..
uvicorn backend.app.main:app --reload --port 8000
# in another terminal:
cd frontend && npm run dev
```

Vite proxies `/api` to FastAPI. The API health check is `GET /api/v1/health` and remains public.
Local development stores SQLite in `./hopstats.sqlite3` by default, so it does not require a `/data`
directory. Docker Compose explicitly uses `/data/hopstats.sqlite3` on its named persistent volume.

## CSV imports

Open **Imports** in the web app and choose either the native Untappd check-in
CSV or native Untappd stash CSV. Check-in imports are additive and idempotent.
Stash imports are authoritative full snapshots and require an explicit
confirmation; a valid snapshot removes source items absent from the new file.
Malformed or invalid files never partially change the database. Import history
shows counts and validation errors. The default upload limit is 10 MiB; set
`HOPSTATS_MAX_UPLOAD_BYTES` to change it. Uploaded files are not retained.
Existing replacements from undated exports require a second warning
acknowledgement; dated exports older than the latest trusted snapshot are also
blocked unless explicitly overridden. Imports are designed for the default
single-worker deployment.

See [docs/imports.md](docs/imports.md) for supported headers, matching rules,
the importer extension contract, privacy guidance, and known limitations.

Inventory is read-only and available from **Inventory**. **Locations** manages database-owned roots,
children, descriptions, stable-ID moves/renames, and aliases while showing the configured hierarchy,
descendant-inclusive counts, and unresolved records. All application data APIs require the authenticated owner.

See [docs/inventory.md](docs/inventory.md) for the inventory and locations API contract.

**Analytics** provides user-scoped check-in discovery/repeat breakdowns and
activity/lifetime trend charts. See [docs/analytics.md](docs/analytics.md) for
metric definitions, date/timezone rules, the API contract, and query design.

## Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
curl http://127.0.0.1:8000/api/v1/health

# Inspect accounts after startup. On an empty database, bootstrap the first account:
docker compose exec hopstats python -m backend.app.cli list-accounts
docker compose exec hopstats python -m backend.app.cli bootstrap --username owner
```

The compiled frontend and API are served by one container. SQLite is stored at `/data/hopstats.sqlite3`
in named volume `hopstats-data`, so container recreation does not erase it. Use `HOPSTATS_PORT` and
`HOPSTATS_BIND_ADDRESS` to change the published address/port. ARM64 builds are supported; CI performs a
cross-platform image build, while runtime execution on ARM64 must be verified on ARM hardware. CI also runs an
amd64 smoke container, checks the health endpoint and frontend, and verifies the SQLite file remains present
after container recreation; import persistence is covered by the backend integration tests.

## Tests and checks

```bash
pytest
ruff check backend && ruff format --check backend
cd frontend && npm run lint && npm run format && npm run typecheck && npm test && npm run build
```

The acceptance checks also validate the weekly Dependabot configuration in
`.github/dependabot.yml`.

### Frontend linting

Run `npm run lint` from `frontend/`. The flat ESLint configuration uses
`@eslint/js`, `typescript-eslint` and `eslint-plugin-react-hooks` and fails on
warnings or unused disable directives. It covers application code, hooks,
API clients, utilities, Vitest tests and setup, Playwright specs and fixtures,
and authored tooling including ESLint, PostCSS, Vite, Vitest and Playwright
configuration.

- All TypeScript files use the type-checked recommended rules and
  `tsconfig.eslint.json`. The lint project includes test and tooling files
  without adding them to the production build projects. JavaScript tooling
  uses ESLint's recommended JavaScript rules.
- React sources enforce `rules-of-hooks` and `exhaustive-deps` as errors. The
  configuration selects those two rules from the plugin's recommended preset.
- Source files use browser globals. Node tooling uses Node globals, and
  Playwright tests can also refer to the browser in page callbacks. Vitest
  tests import their test APIs and can use synchronous implementations of
  promise-returning mocks without triggering `require-await`.
- ESLint ignores its default dependency and Git directories, `dist/`,
  `coverage/`, `playwright-report/`, `test-results/`, and the generated
  `vite.config.js` and `vite.config.d.ts`. Keep rule suppressions local to
  the affected expression and state why the rule is inapplicable.

Use Node 22.13 or newer in the Node 22 line for ESLint 10. TypeScript 7.0.2
still runs the build and application typecheck through the
`typescript-native` alias. Type-aware ESLint uses Microsoft's TypeScript 6
compatibility package because TypeScript 7.0 lacks the compiler API the
stable parser requires. Keep both versions compatible when updating the
lockfile and use `npm ci` to install it.

On the 2 GB Raspberry Pi 4B, the full lint run took about two minutes and
used about 1 GiB of peak memory. Run frontend checks sequentially on the Pi.
For a focused local check, pass file paths to `npm exec -- eslint` with
`--max-warnings 0`.

ESLint checks code patterns, `npm run typecheck` checks the application
project with the compiler, and `npm run format` checks formatting with
Prettier. CI runs all three along with the build, Vitest and the existing
multi-browser Playwright suite. This linting work is standalone technical debt.

## M5 authentication and deployment

The first migration adds nullable password credentials to existing users and separate `auth_sessions`,
`auth_login_attempts`, and `auth_audit_events` tables. Existing IDs and all user-owned data remain unchanged. Startup
applies migrations idempotently and never creates an implicit account; sessions persist in `/data/hopstats.sqlite3`
across restarts.

Provision the first password interactively (never as a command-line argument):

```bash
docker compose exec hopstats python -m backend.app.cli list-accounts
docker compose exec hopstats python -m backend.app.cli set-password --user-id 1
docker compose exec hopstats python -m backend.app.cli rename-user --user-id 1 --username owner
docker compose exec hopstats python -m backend.app.cli create-user --username second
docker compose exec hopstats python -m backend.app.cli revoke-sessions --user-id 1
```

`bootstrap --username NAME` is only for an empty database. `change-password` and `reset-password` are aliases for
`set-password`; changing a password revokes every active session. The CLI prints account status only and never prints
credentials or session tokens. User IDs remain stable when usernames change. There is no public registration or
default password.

The browser uses an HttpOnly opaque session cookie. Only a SHA-256 hash of each session token is stored in SQLite.
State-changing requests use a double-submit CSRF cookie/header pair plus Origin validation. Login, logout, and imports
are covered; future write APIs should use the same dependency.

For direct HTTPS or a Cloudflare Tunnel, set `HOPSTATS_COOKIE_SECURE=true` and configure
`HOPSTATS_ALLOWED_ORIGINS=https://your-public-hostname`. Cloudflare Access can add a boundary but does not replace
HopStats authentication. For trusted HTTP development only, set `HOPSTATS_COOKIE_SECURE=false` and keep the service
on loopback or a trusted LAN. Do not expose the database volume, `.env`, or location secret through a web server.

Do not place real Untappd exports or personal inventory data in this repo.

## License

MIT. See [LICENSE](LICENSE).

## Beer Explorer

The catalogue and personal beer details are documented in
[Beer Explorer M10.2](docs/explorer-m10-2.md) and
[Beer Details & Check-in History M10.3](docs/explorer-m10-3.md).
See the [Explorer roadmap](docs/roadmap.md) for acceptance status.
Imported check-ins are read-only; make changes in Untappd.
