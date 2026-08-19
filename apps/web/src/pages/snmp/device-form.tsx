import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  SNMP_AUTH_PROTOCOLS,
  SNMP_DEVICE_CATEGORIES,
  SNMP_PRIV_PROTOCOLS,
  type SnmpAuthProtocol,
  type SnmpDevice,
  type SnmpDeviceCategory,
  type SnmpDeviceInput,
  type SnmpPrivProtocol,
  type SnmpSecurityLevel,
  type SnmpVersion,
} from '@noc/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ApiRequestError, api } from '@/lib/api';

interface Draft {
  name: string;
  category: SnmpDeviceCategory;
  host: string;
  branchId: string | null;
  port: string;
  version: SnmpVersion;
  description: string;
  enabled: boolean;
  community: string;
  securityName: string;
  securityLevel: SnmpSecurityLevel;
  authProtocol: SnmpAuthProtocol;
  authKey: string;
  privProtocol: SnmpPrivProtocol;
  privKey: string;
}

function draftFrom(device: SnmpDevice | null, defaultVersion: SnmpVersion): Draft {
  return {
    name: device?.name ?? '',
    category: device?.category ?? 'router',
    host: device?.host ?? '',
    branchId: device?.branchId ?? null,
    port: String(device?.port ?? 161),
    version: device?.version ?? defaultVersion,
    description: device?.description ?? '',
    enabled: device?.enabled ?? true,
    // Credentials are never sent to the browser, so the field always starts blank.
    community: '',
    securityName: device?.securityName ?? '',
    securityLevel: device?.securityLevel ?? 'authPriv',
    authProtocol: device?.authProtocol ?? 'sha',
    authKey: '',
    privProtocol: device?.privProtocol ?? 'aes',
    privKey: '',
  };
}

const CATEGORY_LABELS: Record<SnmpDeviceCategory, string> = {
  router: 'Router',
  switch: 'Switch',
  firewall: 'Firewall',
  server: 'Server',
  'access-point': 'Access point',
  gateway: 'Gateway',
  other: 'Other',
};

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-xs text-destructive">
      {message}
    </p>
  );
}

/**
 * Add or edit one device. Blank credential fields mean "keep what is stored",
 * which is why an existing secret is never pre-filled — the server applies the
 * same rule.
 */
export function DeviceForm({
  device,
  defaultVersion,
  onSaved,
  onCancel,
}: {
  device: SnmpDevice | null;
  defaultVersion: SnmpVersion;
  onSaved: (device: SnmpDevice) => void;
  onCancel: () => void;
}) {
  const { data: branchData } = useQuery({ queryKey: ['branches'], queryFn: api.branches });
  const [draft, setDraft] = useState<Draft>(() => draftFrom(device, defaultVersion));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const isV3 = draft.version === '3';
  const complete = draft.name.trim().length > 0 && draft.host.trim().length > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!complete) return;
    setSaving(true);
    setErrors({});

    const input: SnmpDeviceInput = {
      name: draft.name.trim(),
      category: draft.category,
      host: draft.host.trim(),
      branchId: draft.branchId,
      port: Number(draft.port) || 161,
      version: draft.version,
      description: draft.description.trim(),
      enabled: draft.enabled,
      ...(draft.community ? { community: draft.community } : {}),
      ...(isV3
        ? {
            securityName: draft.securityName.trim(),
            securityLevel: draft.securityLevel,
            authProtocol: draft.authProtocol,
            privProtocol: draft.privProtocol,
            ...(draft.authKey ? { authKey: draft.authKey } : {}),
            ...(draft.privKey ? { privKey: draft.privKey } : {}),
          }
        : {}),
    };

    try {
      const saved = device
        ? await api.updateSnmpDevice(device.id, input)
        : await api.createSnmpDevice(input);
      toast.success(device ? 'Device updated' : `${saved.device.name} added`);
      onSaved(saved.device);
    } catch (error) {
      if (error instanceof ApiRequestError) {
        setErrors(error.details);
        toast.error(error.message);
      } else {
        toast.error('Could not save the device');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <form onSubmit={(event) => void submit(event)}>
        <CardHeader>
          <CardTitle className="text-base">{device ? `Edit ${device.name}` : 'Add device'}</CardTitle>
          <CardDescription>
            Identify the device, choose where it belongs, then configure how this server reaches its SNMP agent.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <section className="space-y-4" aria-labelledby="snmp-device-identity">
            <h3 id="snmp-device-identity" className="text-sm font-medium">Device identity</h3>
            <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="snmp-name">Device name</Label>
              <Input
                id="snmp-name"
                value={draft.name}
                maxLength={120}
                required
                autoFocus
                placeholder="Core switch"
                aria-describedby={errors.name ? 'snmp-name-error' : undefined}
                aria-invalid={errors.name ? true : undefined}
                onChange={(event) => set('name', event.target.value)}
              />
              <FieldError id="snmp-name-error" message={errors.name} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="snmp-category">Type</Label>
              <Select value={draft.category} onValueChange={(value) => set('category', value as SnmpDeviceCategory)}>
                <SelectTrigger id="snmp-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SNMP_DEVICE_CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>{CATEGORY_LABELS[category]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="snmp-host">IP address / hostname</Label>
              <Input
                id="snmp-host"
                value={draft.host}
                maxLength={253}
                required
                placeholder="192.168.1.1"
                aria-describedby={errors.host ? 'snmp-host-error' : 'snmp-host-hint'}
                aria-invalid={errors.host ? true : undefined}
                onChange={(event) => set('host', event.target.value)}
              />
              {errors.host ? (
                <FieldError id="snmp-host-error" message={errors.host} />
              ) : (
                <p id="snmp-host-hint" className="text-xs text-muted-foreground">Address of the SNMP agent.</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="snmp-branch">Branch</Label>
              <Select
                value={draft.branchId ?? 'standalone'}
                onValueChange={(value) => set('branchId', value === 'standalone' ? null : value)}
              >
                <SelectTrigger id="snmp-branch" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standalone">None / Standalone</SelectItem>
                  {(branchData?.branches ?? []).map((branch) => (
                    <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          </section>

          <Separator />

          <section className="space-y-4" aria-labelledby="snmp-device-connection">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 id="snmp-device-connection" className="text-sm font-medium">Polling connection</h3>
                <p className="mt-1 text-xs text-muted-foreground">Connection settings used by the built-in poller.</p>
              </div>
              <div className="flex items-center gap-3">
                <Switch id="snmp-enabled" checked={draft.enabled} onCheckedChange={(value) => set('enabled', value)} />
                <Label htmlFor="snmp-enabled" className="font-normal">Poll on schedule</Label>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="snmp-version">SNMP version</Label>
                <Select value={draft.version} onValueChange={(value) => set('version', value as SnmpVersion)}>
                  <SelectTrigger id="snmp-version" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">v1</SelectItem>
                    <SelectItem value="2c">v2c</SelectItem>
                    <SelectItem value="3">v3 (authenticated)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="snmp-port">Port</Label>
                <Input
                  id="snmp-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={draft.port}
                  aria-describedby={errors.port ? 'snmp-port-error' : undefined}
                  onChange={(event) => set('port', event.target.value)}
                />
                <FieldError id="snmp-port-error" message={errors.port} />
              </div>
            </div>
          </section>

          <Separator />

          <section className="space-y-4" aria-labelledby="snmp-device-credentials">
            <div>
              <h3 id="snmp-device-credentials" className="text-sm font-medium">Credentials</h3>
              <p className="mt-1 text-xs text-muted-foreground">Secrets are encrypted at rest and never returned to the browser.</p>
            </div>

          {isV3 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="snmp-security-name">Security name</Label>
                <Input
                  id="snmp-security-name"
                  value={draft.securityName}
                  maxLength={64}
                  placeholder="noc-monitor"
                  aria-describedby={errors.securityName ? 'snmp-security-name-error' : undefined}
                  onChange={(event) => set('securityName', event.target.value)}
                />
                <FieldError id="snmp-security-name-error" message={errors.securityName} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="snmp-security-level">Security level</Label>
                <Select
                  value={draft.securityLevel}
                  onValueChange={(value) => set('securityLevel', value as SnmpSecurityLevel)}
                >
                  <SelectTrigger id="snmp-security-level" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="noAuthNoPriv">No authentication, no privacy</SelectItem>
                    <SelectItem value="authNoPriv">Authentication only</SelectItem>
                    <SelectItem value="authPriv">Authentication and privacy</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="snmp-auth-protocol">Authentication protocol</Label>
                <Select
                  value={draft.authProtocol}
                  onValueChange={(value) => set('authProtocol', value as SnmpAuthProtocol)}
                >
                  <SelectTrigger id="snmp-auth-protocol" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SNMP_AUTH_PROTOCOLS.map((protocol) => (
                      <SelectItem key={protocol} value={protocol}>
                        {protocol.toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="snmp-auth-key">Authentication key</Label>
                <Input
                  id="snmp-auth-key"
                  type="password"
                  autoComplete="new-password"
                  value={draft.authKey}
                  placeholder={device?.hasAuthKey ? 'Stored — leave blank to keep' : 'At least 8 characters'}
                  aria-describedby={errors.authKey ? 'snmp-auth-key-error' : undefined}
                  onChange={(event) => set('authKey', event.target.value)}
                />
                <FieldError id="snmp-auth-key-error" message={errors.authKey} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="snmp-priv-protocol">Privacy protocol</Label>
                <Select
                  value={draft.privProtocol}
                  onValueChange={(value) => set('privProtocol', value as SnmpPrivProtocol)}
                >
                  <SelectTrigger id="snmp-priv-protocol" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SNMP_PRIV_PROTOCOLS.map((protocol) => (
                      <SelectItem key={protocol} value={protocol}>
                        {protocol.toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="snmp-priv-key">Privacy key</Label>
                <Input
                  id="snmp-priv-key"
                  type="password"
                  autoComplete="new-password"
                  value={draft.privKey}
                  placeholder={device?.hasPrivKey ? 'Stored — leave blank to keep' : 'At least 8 characters'}
                  aria-describedby={errors.privKey ? 'snmp-priv-key-error' : undefined}
                  onChange={(event) => set('privKey', event.target.value)}
                />
                <FieldError id="snmp-priv-key-error" message={errors.privKey} />
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2 lg:col-span-1">
                <Label htmlFor="snmp-community">Community string</Label>
                <Input
                  id="snmp-community"
                  type="password"
                  autoComplete="new-password"
                  value={draft.community}
                  placeholder={
                    device?.hasCommunity ? 'Stored — leave blank to keep' : 'Blank uses the default from Settings'
                  }
                  aria-describedby="snmp-community-hint"
                  onChange={(event) => set('community', event.target.value)}
                />
                <p id="snmp-community-hint" className="text-xs text-muted-foreground">
                  Leave blank to use the default from Settings.
                </p>
              </div>

            </div>
          )}
          </section>

          <Separator />

          <div className="space-y-2">
            <Label htmlFor="snmp-description">Notes (optional)</Label>
            <Input
              id="snmp-description"
              value={draft.description}
              maxLength={500}
              placeholder="Rack A1, uplink to core"
              onChange={(event) => set('description', event.target.value)}
            />
          </div>

        </CardContent>

        <CardFooter className="justify-end gap-2 border-t">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !complete}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            {device ? 'Save changes' : 'Add device'}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
