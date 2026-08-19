import { useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, PlugZap, RotateCcw, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import type { FeatureManifest, FeatureState, SettingValue } from '@noc/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Icon } from '@/components/icon';
import { ApiRequestError, api } from '@/lib/api';
import { useUpdateFeature } from '@/lib/features';
import { SettingFieldControl, isSecretPlaceholder } from './setting-field';
import { SnmpAgentInstaller } from './snmp-agent-installer';

type Draft = Record<string, SettingValue>;

/**
 * One feature's settings, rendered entirely from its manifest.
 * Nothing here knows what any particular feature does — add a manifest entry
 * and its configuration UI appears with validation, secrets and env locks.
 */
export function FeatureSettingsCard({
  feature,
  state,
  canEdit,
  testable,
}: {
  feature: FeatureManifest;
  state: FeatureState | undefined;
  canEdit: boolean;
  /** The server has a connection probe for this feature. */
  testable: boolean;
}) {
  const [draft, setDraft] = useState<Draft>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const update = useUpdateFeature();

  const locked = useMemo(() => new Set(state?.lockedKeys ?? []), [state]);
  const dirty = Object.keys(draft).length > 0;

  // Fields keep their manifest order, grouped by their optional `group` label.
  const groups = useMemo(() => {
    const map = new Map<string, typeof feature.settings>();
    for (const field of feature.settings) {
      const key = field.group ?? '';
      map.set(key, [...(map.get(key) ?? []), field]);
    }
    return [...map.entries()];
  }, [feature]);

  function valueFor(key: string) {
    if (key in draft) return draft[key] as SettingValue;
    return state?.values[key] ?? null;
  }

  async function save() {
    setErrors({});
    try {
      await update.mutateAsync({ id: feature.id, values: draft });
      setDraft({});
      toast.success(`${feature.name} settings saved`);
    } catch (err) {
      if (err instanceof ApiRequestError && Object.keys(err.details).length > 0) {
        setErrors(err.details);
        toast.error('Some settings need attention');
      } else {
        toast.error(err instanceof Error ? err.message : 'Could not save settings');
      }
    }
  }

  async function toggleEnabled(enabled: boolean) {
    try {
      await update.mutateAsync({ id: feature.id, enabled });
      toast.success(`${feature.name} ${enabled ? 'enabled' : 'disabled'}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the feature');
    }
  }

  async function reset() {
    try {
      await api.resetFeature(feature.id);
      setDraft({});
      await update.mutateAsync({ id: feature.id, values: {} });
      toast.success(`${feature.name} restored to defaults`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not reset the feature');
    }
  }

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await api.testFeature(feature.id));
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof ApiRequestError ? err.message : 'Test failed',
      });
    } finally {
      setTesting(false);
    }
  }

  const enabled = state?.enabled ?? feature.enabledByDefault;

  return (
    <Card id={feature.id} className="scroll-mt-20">
      <CardHeader>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 gap-3">
            <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Icon name={feature.icon} className="size-4" />
            </div>
            <div className="space-y-1">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                {feature.name}
                {state && !state.configured ? (
                  <Badge
                    variant="outline"
                    className="gap-1 border-status-warn/50 bg-status-warn/15 text-[10px] font-semibold"
                  >
                    <TriangleAlert className="size-3 text-status-warn" />
                    Needs setup
                  </Badge>
                ) : null}
              </CardTitle>
              <CardDescription className="max-w-2xl">{feature.description}</CardDescription>
              {feature.docsUrl ? (
                <a
                  href={feature.docsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  Documentation <ExternalLink className="size-3" />
                </a>
              ) : null}
            </div>
          </div>

          {!feature.alwaysOn ? (
            <div className="flex shrink-0 items-center gap-2 self-start">
              <Label htmlFor={`enable-${feature.id}`} className="text-xs text-muted-foreground">
                {enabled ? 'Enabled' : 'Disabled'}
              </Label>
              <Switch
                id={`enable-${feature.id}`}
                checked={enabled}
                disabled={!canEdit || update.isPending}
                onCheckedChange={(checked) => void toggleEnabled(checked)}
              />
            </div>
          ) : (
            <Badge variant="secondary" className="shrink-0 self-start text-[10px] uppercase">
              Always on
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {groups.map(([groupName, fields], index) => (
          <div key={groupName || 'default'} className="space-y-4">
            {groupName ? (
              <div className="flex items-center gap-3">
                <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {groupName}
                </h4>
                <Separator className="flex-1" />
              </div>
            ) : index > 0 ? (
              <Separator />
            ) : null}

            {fields.map((field) => {
              const value = valueFor(field.key);
              return (
                <SettingFieldControl
                  key={field.key}
                  field={field}
                  value={
                    field.type === 'secret' && !(field.key in draft)
                      ? (state?.values[field.key] ?? { __secret: true, isSet: false })
                      : value
                  }
                  locked={!canEdit || locked.has(field.key) || Boolean(field.envOnly)}
                  error={errors[field.key]}
                  onChange={(next) => {
                    setDraft((prev) => ({ ...prev, [field.key]: next }));
                    setErrors(({ [field.key]: _removed, ...rest }) => rest);
                  }}
                />
              );
            })}
          </div>
        ))}

        {feature.id === 'snmp-monitoring' ? (
          <SnmpAgentInstaller state={state} canEdit={canEdit} settingsDirty={dirty} />
        ) : null}

        {testResult ? (
          <Alert variant={testResult.ok ? 'default' : 'destructive'}>
            {testResult.ok ? (
              <CheckCircle2 className="size-4 text-status-ok" />
            ) : (
              <TriangleAlert className="size-4" />
            )}
            <AlertDescription>{testResult.message}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>

      <CardFooter className="flex flex-wrap items-center gap-3 border-t pt-4">
        <Button onClick={() => void save()} disabled={!canEdit || !dirty || update.isPending}>
          {update.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
          Save changes
        </Button>

        {dirty ? (
          <Button variant="ghost" onClick={() => { setDraft({}); setErrors({}); }}>
            Discard
          </Button>
        ) : null}

        {testable ? (
          <Button variant="outline" onClick={() => void testConnection()} disabled={!canEdit || testing}>
            {testing ? <Loader2 className="size-4 animate-spin" /> : <PlugZap className="size-4" />}
            Test connection
          </Button>
        ) : null}

        <Button
          variant="ghost"
          className="text-muted-foreground"
          onClick={() => void reset()}
          disabled={!canEdit || update.isPending}
        >
          <RotateCcw className="size-4" />
          Reset
        </Button>

        <div className="w-full pt-1 text-xs text-muted-foreground sm:ml-auto sm:w-auto sm:pt-0 sm:text-right">
          {state?.updatedAt
            ? `Updated ${new Date(state.updatedAt).toLocaleString()}${state.updatedBy ? ` by ${state.updatedBy}` : ''}`
            : 'Never configured'}
        </div>
      </CardFooter>
    </Card>
  );
}

export { isSecretPlaceholder };
