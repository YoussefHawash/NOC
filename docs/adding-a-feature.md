# Adding a feature

A worked example: adding **Maintenance windows**, a feature with its own page,
its own settings and an external API it talks to.

## 1. Declare the manifest

`packages/shared/src/features.ts`:

```ts
defineFeature({
  id: 'maintenance',
  name: 'Maintenance windows',
  description: 'Scheduled work that suppresses alerts for the affected devices.',
  category: 'monitoring',
  icon: 'Activity',
  enabledByDefault: false,
  nav: {
    path: '/maintenance',
    label: 'Maintenance',
    icon: 'Activity',
    order: 25,
    section: 'operations',
    minRole: 'operator',
  },
  settings: [
    {
      key: 'calendarEndpoint',
      label: 'Change calendar endpoint',
      type: 'url',
      description: 'Read-only feed of approved change windows.',
      group: 'Source',
    },
    {
      key: 'calendarApiKey',
      label: 'Calendar API key',
      type: 'secret',
      group: 'Source',
    },
    {
      key: 'suppressAlerts',
      label: 'Suppress alerts during a window',
      type: 'boolean',
      defaultValue: true,
      group: 'Behaviour',
    },
    {
      key: 'lookaheadSeconds',
      label: 'Look-ahead',
      type: 'duration',
      description: 'How far in advance to load upcoming windows.',
      defaultValue: 86400,
      min: 3600,
      max: 604800,
      group: 'Behaviour',
    },
  ],
})
```

Reload the browser. The Settings → Monitoring tab already has a **Maintenance
windows** card with a URL field, a password field, a toggle and a duration input
— validated, encrypted, audit-logged. The sidebar entry appears as soon as the
feature is enabled, and only for operators and above.

If the icon you want isn't available, add its `lucide-react` name to
`ICON_NAMES` in `packages/shared/src/types.ts` and register it in
`apps/web/src/components/icon.tsx`.

## 2. Add the route

`apps/web/src/app.tsx`:

```tsx
<Route path="/maintenance" element={<FeaturePlaceholder featureId="maintenance" />} />
```

Ship the placeholder first, then replace it with the real page:

```tsx
<Route
  path="/maintenance"
  element={
    <ProtectedRoute role="operator">
      <MaintenancePage />
    </ProtectedRoute>
  }
/>
```

## 3. Add the backend (only if it needs one)

`apps/server/src/features/index.ts`:

```ts
{
  id: 'maintenance',
  router: (settings) => {
    const router = Router();
    router.get('/windows', requireAuth, async (_req, res, next) => {
      try {
        const cfg = await settings.getConfig('maintenance');   // secrets decrypted
        if (!cfg.calendarEndpoint) return res.json({ windows: [] });

        const upstream = await fetch(String(cfg.calendarEndpoint), {
          headers: { authorization: `Bearer ${cfg.calendarApiKey}` },
        });
        res.json({ windows: await upstream.json() });
      } catch (err) {
        next(err);
      }
    });
    return router;
  },
  test: async (settings) => {
    const cfg = await settings.getConfig('maintenance');
    if (!cfg.calendarEndpoint) return { ok: false, message: 'No endpoint configured' };
    const res = await fetch(String(cfg.calendarEndpoint));
    return { ok: res.ok, message: res.ok ? 'Calendar reachable' : `HTTP ${res.status}` };
  },
}
```

The router mounts at `/api/maintenance`, already behind `attachUser`. Registering
`test` makes a **Test connection** button appear on the Settings card.

## 4. Consume it in the page

```tsx
const { data } = useQuery({
  queryKey: ['maintenance', 'windows'],
  queryFn: () => fetch('/api/maintenance/windows').then((r) => r.json()),
});
```

## Checklist

- [ ] Manifest added, `id` stable and kebab-case
- [ ] Every configurable value is a `SettingField` — nothing hard-coded, no `process.env`
- [ ] Credentials use `type: 'secret'`
- [ ] Route added; role-gated if the nav entry sets `minRole`
- [ ] Empty and error states use `<EmptyState>`; no invented data
- [ ] `pnpm typecheck` passes
- [ ] Settings round-trip verified: saved, reloaded, secret is ciphertext on disk
