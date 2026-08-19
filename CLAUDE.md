# CLAUDE.md — working agreement & design guidelines

Guidance for anyone (human or AI) writing code in this repository. Read
[ARCHITECTURE.md](./ARCHITECTURE.md) first for how the system fits together;
this file is about *how we build*.

---

## Commands

```bash
pnpm install            # bootstrap the workspace (pnpm only — do not use npm/yarn)
pnpm dev                # API on :4000 + web on :5173
pnpm dev:server         # API only
pnpm dev:web            # web only
pnpm typecheck          # every workspace — must pass before any commit
pnpm build              # production build of the SPA
node scripts/hash-password.mjs 'pw'   # hash a superadmin password
```

Add a shadcn/ui component with `pnpm --filter @noc/web dlx shadcn@latest add <name>`.
Vendored components in `src/components/ui/` are **our code** — edit them when the
design system needs it, don't wrap them in another layer.

---

## The one rule that matters

> **Every feature is declared once, in `packages/shared/src/features.ts`, and
> every configurable value it needs is a `SettingField` in that manifest.**

No feature reads `process.env` directly. No feature hard-codes an endpoint, an
API key, a threshold or an interval. If a value might differ between two
deployments — or might need changing at 3am without a redeploy — it is a setting,
and it shows up on the Settings page automatically.

### Adding a feature

1. **Declare it** — append a manifest to `FEATURES`. Give it a stable kebab-case
   `id` (it is also the settings namespace; renaming it orphans stored config).
2. **Route it** — if it has `nav`, add its route in `apps/web/src/app.tsx`. Start
   from `<FeaturePlaceholder featureId="…" />` and replace it with the real page.
3. **Back it** — if it needs server behaviour, register a `FeatureBackend` in
   `apps/server/src/features/index.ts` (`router` for endpoints, `test` for a
   connection probe that becomes a "Test connection" button).
4. **Read config** with `await settings.getConfig('<id>')`. Never `process.env`.

The sidebar entry, the Settings card, validation, secret encryption, env locking,
role gating and the audit trail all come for free. If you find yourself writing
bespoke UI to configure something, stop — that is the signal you skipped step 1.

### Choosing field types

| Use | For |
| --- | --- |
| `secret` | anything that grants access: API keys, passwords, webhook URLs with tokens |
| `url` | endpoints — validated as http(s) server-side |
| `duration` | time spans, always in **seconds**, rendered with a unit hint |
| `number` | counts and sizes; always set `min`/`max` |
| `select` | closed sets — never a free-text field with a documented convention |
| `boolean` | feature sub-toggles |

Give every field a `description` written for the operator who will read it at
3am, not for the developer who wrote it. Group related fields with `group`.
Mark bootstrap-critical values `envOnly`.

---

## Design guidelines (UI)

The audience is an operator watching this screen for eight hours. Design for
**calm, density and truth**.

### Colour

- Use the semantic tokens: `bg-background`, `text-muted-foreground`, `border`,
  `bg-card`, `text-primary`. **Never** hard-code a hex value or a raw Tailwind
  palette colour (`text-red-500`) in a feature.
- Status colours are a controlled vocabulary — `--status-ok`, `--status-warn`,
  `--status-critical`, `--status-unknown`, `--status-maintenance`. Use them for
  operational state and nothing else. Never repurpose `critical` for decoration.
- Colour is never the only signal. Pair every status colour with text or an icon
  (see `<StatusLabel />`). Roughly 1 in 12 men has a colour vision deficiency,
  and NOC screens get photographed, projected and printed.
- Both themes are first-class; dark is the default. Anything you add must be
  legible in both — check before you call it done.

### Layout & density

- Page structure is always: `<PageHeader>` (what this is + primary actions), then
  content. Don't invent a second header pattern.
- Prefer tables and compact cards over sprawling dashboards. An operator scanning
  for the one broken thing should not have to scroll.
- Spacing scale: `gap-2` inside a control, `gap-4` between cards, `space-y-6`
  between page sections. Consistency beats bespoke tuning.
- Numbers use tabular figures (already set on `body`) so columns align.

### Honesty

- **Never invent data.** Empty means empty: show `—` and an empty state, not a
  plausible-looking zero or a demo chart. An NOC that guesses is worse than one
  that says nothing.
- Every empty state uses `<EmptyState>`: say what belongs here, why it is empty,
  and give exactly one next action (usually a deep link into Settings).
- Surface degradation. The header shows API reachability; features that are
  enabled but unconfigured get an amber pip in the sidebar and a "Needs setup"
  badge. Never hide a broken thing to keep the UI tidy.
- Loading states are `<Skeleton>` or a single spinner — never a layout that jumps
  when data arrives.

### Interaction

- Destructive and irreversible actions confirm first, and say what will happen.
- Forms are dirty-tracked: "Save changes" is disabled until something changes,
  and "Discard" appears only when there is something to discard.
- Every mutation gives feedback — a `toast.success` / `toast.error` from `sonner`.
- Errors are actionable: say what failed *and* what to do. "Endpoint URL must be
  a valid http(s) URL", not "Invalid input".

### Accessibility

- Every input has a `<Label htmlFor>`; every icon-only button has `aria-label`.
- Descriptions and errors are wired with `aria-describedby` (see
  `SettingFieldControl` — copy that pattern).
- Keep the visible focus ring. Respect `prefers-reduced-motion` (already handled
  globally).
- Text on a coloured surface must clear WCAG AA (4.5:1).

---

## Code conventions

**TypeScript everywhere, strict, no `any`.** `noUncheckedIndexedAccess` is on —
handle the `undefined`, don't cast it away. `as` is a smell; prefer a type guard.

**Naming.** Files are kebab-case. Components are PascalCase. Feature ids are
kebab-case; setting keys are camelCase. Durations end in `Seconds`, counts are
plural nouns (`maxConcurrentPolls`).

**Imports.** Web code imports via the `@/` alias. Server and package code use
explicit `.js` extensions on relative imports (ESM, run through `tsx`).

**Comments explain *why*, never *what*.** No comment that restates the line below
it. Do comment: security decisions, non-obvious ordering, deliberate trade-offs,
anything that would look like a bug to a reader who lacks context.

**Errors.** Server: throw or `next(err)`; the error middleware formats the
response and hides internals in production. Client: catch `ApiRequestError`, use
`err.details` for field-level messages.

**Logging.** `pino` only, structured, never `console.log` in server code. Never
log a secret, a token or a cookie — the redaction list in `config/logger.ts` is a
safety net, not permission to be careless.

---

## Security rules

These are not negotiable:

1. **Secrets never reach the browser.** The API sends `{ __secret, isSet }`. If
   you are tempted to send a real secret value to render something, redesign.
2. **The server is the authority.** Client-side role checks are affordances.
   Every mutating endpoint calls `requireRole()`.
3. **No tokens in `localStorage`.** Auth is an httpOnly cookie, by design.
4. **Validate on the server**, from the manifest. Client validation is a courtesy.
5. **Audit every configuration change** — actor, target, and changed *keys only*.
6. **Never widen CORS** beyond `WEB_ORIGIN`, and never enable
   `credentials: true` with a wildcard origin.
7. Anything reachable from the internet with a password gets rate limiting.

---

## Testing & verification

There is no test suite yet — when you add one, prefer integration tests over unit
tests for the API (real Express app, real repository against a temp directory).

**Do not use a Chrome extension, browser automation, screenshots, or DOM snapshots
for routine verification.** They consume too many tokens. Use the lightest useful
check instead: typechecking, builds, automated tests, or `curl`. Only perform
interactive browser verification when the user explicitly asks for it.

Until then, at minimum before calling work done:

- `pnpm typecheck` passes across all workspaces.
- The affected flow was exercised with an automated test or via `curl` against a
  running server when applicable, and the actual output was checked — not assumed.
- New settings round-trip: save, reload, confirm persisted and (for secrets)
  confirm the stored value is ciphertext in `data/settings.json`.

Report what you actually verified. If something is untested, say so.
