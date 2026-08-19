# Architecture

NOC Portal is a monitoring front door for a network that spans many branches and
many devices. This document explains how the system is put together and, more
importantly, **why** — so that the tenth feature added is as clean as the first.

---

## 1. Shape of the system

```
Browser (React SPA)
   |  same-origin /api/*  (httpOnly session cookie)
   v
API server (Node + Express)
   |                    \
   |                     \--> Microsoft Entra ID  (OIDC, auth-code + PKCE)
   v
Storage (@noc/db)  ->  PostgreSQL/Prisma in production, JSON fallback locally
   ^
   |
Collectors / integrations (SNMP, ICMP, telemetry push) — to be built
```

There is exactly one API server process. It owns authentication, configuration
and (later) the polling scheduler. The browser holds no tokens and no secrets.

### Monorepo layout

```
noc-portal/
├── apps/
│   ├── server/          @noc/server — Express API, auth, settings, feature backends
│   └── web/             @noc/web    — React SPA (Vite, Tailwind v4, shadcn/ui)
├── packages/
│   ├── shared/          @noc/shared — types + THE FEATURE REGISTRY (no runtime deps)
│   └── db/              @noc/db     — persistence contracts, storage impls, crypto
├── data/                settings.json, audit.log (git-ignored)
├── docs/                deeper guides
└── scripts/             one-off operator tooling
```

`apps/*` are deployables. `packages/*` are libraries with no side effects. The
dependency arrow only ever points **inward**: apps depend on packages, packages
never depend on apps, and `@noc/shared` depends on nothing at all.

Workspaces are managed with **pnpm** (`pnpm-workspace.yaml`) and linked with the
`workspace:*` protocol, so edits in a package are visible immediately with no
build step. Packages are consumed as TypeScript source — Vite compiles them for
the browser, `tsx` for the server. There is no intermediate `dist/` to keep in
sync.

---

## 2. The feature registry — the core idea

Everything in this portal is a **feature**, and every feature is declared exactly
once, in `packages/shared/src/features.ts`:

```ts
defineFeature({
  id: 'topology',                // stable id AND settings namespace
  name: 'Topology',
  description: '…',
  category: 'monitoring',        // which Settings tab it lands in
  icon: 'Network',
  enabledByDefault: true,
  nav: { path: '/topology', label: 'Topology', icon: 'Network', order: 50, section: 'inventory' },
  settings: [ /* SettingField[] */ ],
})
```

One manifest drives four things, with no further wiring:

| Manifest field | Drives |
| -------------- | ------ |
| `nav`          | the sidebar entry, its section, its ordering, its minimum role |
| `settings`     | the Settings page card: inputs, validation, secrets, env locks |
| `category`     | which Settings tab the card appears under |
| `enabledByDefault` / `alwaysOn` | whether the feature (and its nav entry) shows at all |

This is the answer to "every feature I add must appear in Settings so its API
keys and endpoints can be configured": it is not a convention anyone has to
remember, it is the only way to declare a feature.

Server code reads resolved configuration through one call:

```ts
const cfg = await settings.getConfig('telemetry-ingest');
// { protocol: 'prometheus', endpoint: 'https://…', apiKey: 'decrypted', … }
```

---

## 3. Configuration resolution

Every setting resolves through the same four-step ladder, highest priority first:

1. **Environment variable** — `field.envVar`, or the convention
   `NOC_<FEATURE_ID>_<SETTING_KEY>` (e.g. `NOC_TELEMETRY_INGEST_ENDPOINT`).
   Env-supplied values are *locked*: the Settings page shows them read-only with
   a padlock and the variable name. Infrastructure wins over the UI, always.
2. **Stored value** — what an admin saved on the Settings page, in `@noc/db`.
3. **`defaultValue`** from the manifest.
4. `null`.

A feature is `configured` when every `required` field resolves to a value. That
one boolean powers the "Needs setup" badge on the card, the amber pip in the
sidebar, and the banner at the top of Settings.

### Why some settings are env-only

Entra SSO credentials are marked `envOnly`. They must exist *before* anyone can
sign in, so they cannot live behind a login-protected settings page. Bootstrap
configuration belongs in the environment; operational configuration belongs in
the UI.

### Secrets

Fields of type `secret` are:

- encrypted at rest with **AES-256-GCM** (`SETTINGS_ENCRYPTION_KEY`), stored as
  `enc:v1:<iv>:<tag>:<ciphertext>`;
- **never** returned to the browser — the API sends `{ __secret: true, isSet: bool }`;
- left untouched when a form is submitted with the field blank, so saving other
  settings can never silently erase a credential.

Rotating `SETTINGS_ENCRYPTION_KEY` invalidates stored secrets — decryption fails
closed (logged, resolved as `null`), never crashes the server.

---

## 4. Authentication

Two ways in, one session format.

### Microsoft Entra ID (the real one)

OpenID Connect **authorization-code flow with PKCE**, executed server-side:

```
/api/auth/login      -> mint state + nonce + PKCE verifier, stash in a signed
                        10-minute cookie, redirect to Entra
Entra                -> user authenticates, consents
/api/auth/callback   -> verify state, exchange code (+ verifier + client secret),
                        verify id_token against the tenant JWKS (issuer, audience,
                        nonce, expiry), map app roles -> portal role
                     -> issue session cookie, redirect back to the SPA
```

The browser never receives an access token or a refresh token. The session is a
signed JWT in an **httpOnly, SameSite=Lax** cookie (`Secure` in production), so
XSS cannot exfiltrate it and CSRF cannot ride it for cross-site POSTs.

**Role mapping.** Entra app roles arrive in the `roles` claim and map onto three
ordered portal roles:

| Portal role | Granted by | Can |
| ----------- | ---------- | --- |
| `viewer`    | default | read everything |
| `operator`  | `ENTRA_OPERATOR_ROLE` (default `NOC.Operator`) | acknowledge, act |
| `admin`     | `ENTRA_ADMIN_ROLE` (default `NOC.Admin`) | change settings, manage access |

Roles are ordered, so `hasRole(user, 'operator')` is true for an admin. Checks
live in `requireRole()` on the server; the client mirrors them for affordances
only. **The server is the authority** — hiding a button is UX, not security.

### Break-glass local superadmin

A single account from the environment (`SUPERADMIN_EMAIL` + `SUPERADMIN_PASSWORD`
or, in production, `SUPERADMIN_PASSWORD_HASH`), always `admin`, rate-limited to
5 attempts per 15 minutes per IP+email, compared in constant time.

It exists so the portal is usable before Entra is configured, and so a broken
IdP can never lock every administrator out. Once SSO is verified, remove the
password from the environment and it disappears from the login page.

`AUTH_MODE=dev` is a third mode for local development only: every request is a
local admin. The server refuses to boot in production with it set.

---

## 5. Storage

`@noc/db` defines the contracts; implementations are swappable.

```ts
interface SettingsRepository {
  init(): Promise<void>;
  getAll(): Promise<Record<string, StoredFeature>>;
  get(featureId): Promise<StoredFeature | null>;
  put(featureId, patch): Promise<StoredFeature>;
  reset(featureId): Promise<void>;
}
```

Shipping default: the atomically-written JSON repositories, which keep local
development zero-setup. When `DATABASE_URL` is set, the API selects the Prisma
repositories for settings, audit events, branches, tunnels, UCM appliances and
SNMP records. The same repository interfaces serve both backends, so feature
code does not know which storage engine is active.

Apply committed migrations with `pnpm db:deploy` before starting a PostgreSQL-
backed deployment. Uploaded MIB sources remain under `DATA_DIR/mibs` because the
parser requires files. For high-volume telemetry, add TimescaleDB tables rather
than forcing measurements into the configuration models.

---

## 6. Frontend

- **React 19 + Vite 6**, routing by `react-router-dom`, server state by
  **TanStack Query** (no client state library — there is little client state).
- **Tailwind v4** with CSS-variable design tokens, **shadcn/ui** components
  vendored into `src/components/ui/` (they are our code, edit them freely).
- The sidebar is *derived*, never hand-maintained: `buildNav()` reads the shared
  registry, drops disabled features and ones above the user's role, and groups
  the rest into Operations / Inventory / System.
- `useAuth()` exposes the session; `<ProtectedRoute role="admin">` guards routes.
- Dev requests go to `/api/*` and Vite proxies them to `:4000`, so the session
  cookie is same-origin in development exactly as it is in production.

---

## 7. Request lifecycle

```
fetch('/api/settings/features')
  -> helmet, cors(credentials), json body limit, cookie-parser, pino-http
  -> attachUser      : verify session cookie -> req.user (never rejects)
  -> requireAuth     : 401 if anonymous
  -> requireRole     : 403 if under-privileged (writes only)
  -> handler         : SettingsService — resolve, validate, encrypt, persist, audit
  -> errorHandler    : structured JSON; internals hidden in production
```

Validation is server-side and manifest-driven (type, `min`/`max`, `options`,
`required`, URL scheme). Failures return **422** with per-field messages that the
Settings form renders inline against the offending input.

---

## 8. Operational endpoints

| Endpoint | Purpose |
| -------- | ------- |
| `GET /healthz` | liveness — process is up |
| `GET /readyz`  | readiness — a usable auth path exists |
| `GET /api/settings/features` | manifests + state (secrets masked) |
| `PUT /api/settings/features/:id` | update values / enabled (admin) |
| `POST /api/settings/features/:id/test` | run the feature's connection probe (admin) |

---

## 9. Deployment notes

- Put both apps behind one origin (reverse proxy: `/api` → server, everything
  else → the built SPA). Same-origin keeps the cookie simple and CORS unused.
- `trust proxy` is on; terminate TLS at the proxy. `Secure` cookies require it.
- Required in production, enforced at boot by `assertProductionSafety()`:
  `SESSION_SECRET`, `SETTINGS_ENCRYPTION_KEY`, no `AUTH_MODE=dev`, no plaintext
  superadmin password.
- Back up `data/` (or the database). Losing `settings.json` loses configuration;
  losing the encryption key loses every stored secret.

## 10. Deliberate non-goals (for now)

- No collector/poller yet — the scheduler is the next major piece, and belongs in
  `apps/server` (or its own `apps/collector` once it needs to scale separately).
- No multi-tenancy. One portal, one organization, many branches.
- No time-series storage. Telemetry ingest is configured but not yet consumed.
