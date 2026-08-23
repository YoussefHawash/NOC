# NOC Portal

A Network Operations Center portal for monitoring many devices across many
branches. This repository is the **foundation**: authentication, navigation,
configuration, an isolated Python service runner, and the feature system are in
place — monitoring scripts can be added without coupling them to the web tier.

- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — how it works and why
- **[CLAUDE.md](./CLAUDE.md)** — design guidelines and working agreement
- **[docs/adding-a-feature.md](./docs/adding-a-feature.md)** — the 10-minute walkthrough
- **[docs/postgresql.md](./docs/postgresql.md)** — PostgreSQL and Prisma setup

## What's included

- **Microsoft Entra ID SSO** — OIDC auth-code + PKCE, verified ID tokens, app
  roles mapped to `viewer` / `operator` / `admin`, httpOnly session cookie.
- **Break-glass local admin** — get in before SSO is configured; rate-limited.
- **Derived sidebar** — every feature declares its nav entry; nothing is
  hand-maintained.
- **Settings that configure everything** — each feature's endpoints, API keys,
  intervals and thresholds render automatically from its manifest, with
  server-side validation, AES-256-GCM encryption for secrets, environment
  overrides and an audit log.
- **PostgreSQL + Prisma** — production persistence for settings, inventory,
  monitoring configuration and audit history, with JSON storage as the local fallback.
- **Isolated collector services** — independently scheduled scripts, launched
  outside the API process, with
  heartbeats, stored results, editable cycle times, run history, and “Run now.”
- **shadcn/ui + Tailwind v4** design system, dark by default, light supported.

## Quick start

```bash
pnpm install
python3 -m pip install -r services/requirements.txt
cp .env.example .env

# generate the two required keys
echo "SESSION_SECRET=$(openssl rand -hex 32)"
echo "SETTINGS_ENCRYPTION_KEY=$(openssl rand -hex 32)"
# paste both into .env, then set SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD

pnpm dev
```

- Web: <http://localhost:5173>
- API: <http://localhost:4000> (`/healthz`, `/readyz`)

Sign in with the superadmin credentials from `.env`. To skip auth entirely while
developing, set `AUTH_MODE=dev`.

## Connecting Microsoft Entra ID

1. Entra admin center → **App registrations** → **New registration**.
2. Redirect URI, type **Web**: `http://localhost:4000/api/auth/callback`
   (add your production URL too).
3. **Certificates & secrets** → new client secret.
4. **App roles** → create `NOC.Admin` and `NOC.Operator`, assign users/groups.
5. Fill `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` in `.env`,
   restart the API.

The Settings → Platform tab shows these values (read-only, sourced from the
environment) with a status badge, so you can confirm what the server actually
loaded. Once SSO works, remove `SUPERADMIN_PASSWORD` to disable local sign-in.

## Layout

```
apps/server   Express API — auth, settings, feature backends
apps/web      React SPA — shell, sidebar, settings, feature pages
services      Data plane — schedules standalone collectors and writes durable results
packages/shared  types + the feature registry
packages/db      persistence contracts, storage, encryption
```

## Scripts

| Command | Does |
| ------- | ---- |
| `pnpm dev` | run API + web + Python service runner together |
| `pnpm start:services` | run the isolated Python service runner |
| `pnpm typecheck` | typecheck every workspace |
| `pnpm build` | production build of the SPA |
| `pnpm db:deploy` | apply committed Prisma migrations |
| `pnpm db:migrate -- --name change` | create a development migration |
| `pnpm db:studio` | inspect the configured PostgreSQL database |
| `node scripts/hash-password.mjs 'pw'` | hash a superadmin password for production |
