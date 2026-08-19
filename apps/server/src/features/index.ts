import { Router } from 'express';
import type { SettingsService } from '../settings/service.js';
import { createDiagnosticsRouter } from '../diagnostics/routes.js';

/**
 * FEATURE BACK-END REGISTRY
 * =========================
 * A feature that needs server-side behaviour registers it here:
 *
 *   - `router`   mounted at /api/<id>, already behind authentication
 *   - `test`     powers the "Test connection" button on the Settings page
 *
 * Features that are pure UI need no entry at all.
 */

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  detail?: Record<string, unknown>;
}

export interface FeatureBackend {
  /** Feature id from the shared registry. */
  id: string;
  router?: (settings: SettingsService) => Router;
  test?: (settings: SettingsService) => Promise<ConnectionTestResult>;
}

const backends: FeatureBackend[] = [
  {
    id: 'diagnostics',
    router: (settings) => createDiagnosticsRouter(settings),
  },
  {
    id: 'telemetry-ingest',
    // Example probe: proves the pattern and is useful on day one.
    test: async (settings) => {
      const cfg = await settings.getConfig('telemetry-ingest');
      const endpoint = cfg.endpoint as string | null;
      if (!endpoint) return { ok: false, message: 'No endpoint configured' };

      const started = Date.now();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(endpoint, {
          method: 'GET',
          headers: cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {},
          signal: controller.signal,
        });
        clearTimeout(timer);
        return {
          ok: res.ok,
          message: res.ok
            ? `Reachable (HTTP ${res.status}) in ${Date.now() - started}ms`
            : `Endpoint answered with HTTP ${res.status}`,
          detail: { status: res.status, latencyMs: Date.now() - started },
        };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : 'Request failed' };
      }
    },
  },
];

const byId = new Map(backends.map((b) => [b.id, b]));

/** Ids the Settings page should offer a "Test connection" button for. */
export function testableFeatureIds(): string[] {
  return backends.filter((b) => b.test).map((b) => b.id);
}

export function hasConnectionTest(featureId: string): boolean {
  return Boolean(byId.get(featureId)?.test);
}

export async function runConnectionTest(
  featureId: string,
  settings: SettingsService,
): Promise<ConnectionTestResult> {
  const backend = byId.get(featureId);
  if (!backend?.test) return { ok: false, message: 'No connection test registered' };
  return backend.test(settings);
}

/** Mounts every feature router under /api/<feature-id>. */
export function mountFeatureRouters(parent: Router, settings: SettingsService): void {
  for (const backend of backends) {
    if (!backend.router) continue;
    parent.use(`/${backend.id}`, backend.router(settings));
  }
}
