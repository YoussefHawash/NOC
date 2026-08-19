import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  CircleCheckBig,
  CircleX,
  Clock3,
  Database,
  Loader2,
  Pause,
  Pencil,
  Plus,
  RefreshCw,
  Router,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { SnmpDevice, SnmpDeviceCategory } from '@noc/shared';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/empty-state';
import { StatusDot } from '@/components/status';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFeatures } from '@/lib/features';
import { DeviceForm } from './device-form';
import { MibLibraryPanel } from './mib-library';
import { DASH, STATUS_LEVEL, STATUS_TEXT, formatRelative, formatUptime } from './format';

const CATEGORY_ORDER: SnmpDeviceCategory[] = [
  'router',
  'switch',
  'firewall',
  'gateway',
  'access-point',
  'server',
  'other',
];

const CATEGORY_LABELS: Record<SnmpDeviceCategory, string> = {
  router: 'Routers',
  switch: 'Switches',
  firewall: 'Firewalls',
  gateway: 'Gateways',
  'access-point': 'Access points',
  server: 'Servers',
  other: 'Other devices',
};

function SummaryMetric({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number | null;
  icon: typeof Activity;
  tone: 'neutral' | 'ok' | 'critical' | 'unknown';
}) {
  const tones = {
    neutral: 'bg-primary/10 text-primary',
    ok: 'bg-status-ok/15 text-status-ok',
    critical: 'bg-status-critical/15 text-status-critical',
    unknown: 'bg-status-unknown/15 text-status-unknown',
  };

  return (
    <Card className="min-w-40 gap-0 py-0 shadow-none">
      <div className="flex items-center gap-3 p-4">
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${tones[tone]}`}>
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs text-muted-foreground">{label}</p>
          <p className="mt-0.5 text-xl leading-none font-semibold">{value ?? DASH}</p>
        </div>
      </div>
    </Card>
  );
}

/** Live views follow the portal-wide refresh interval from Settings. */
function useRefreshMs(): number {
  const { data } = useFeatures();
  const value = data?.state['platform']?.values['uiRefreshSeconds'];
  return typeof value === 'number' && value >= 5 ? value * 1000 : 30_000;
}

export function SnmpMonitoringPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const refreshMs = useRefreshMs();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['snmp'],
    queryFn: api.snmp,
    refetchInterval: refreshMs,
  });
  const { data: branchData } = useQuery({ queryKey: ['branches'], queryFn: api.branches });

  const [editing, setEditing] = useState<SnmpDevice | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const canEdit = can('admin');
  const canPoll = can('operator');

  const devices = data?.devices ?? [];
  const counts = {
    ok: devices.filter((device) => data?.statuses[device.id]?.state === 'ok').length,
    down: devices.filter((device) => data?.statuses[device.id]?.state === 'down').length,
    unknown: devices.filter((device) => (data?.statuses[device.id]?.state ?? 'unknown') === 'unknown').length,
  };
  const branchNames = new Map((branchData?.branches ?? []).map((branch) => [branch.id, branch.name]));
  const categorizedDevices = CATEGORY_ORDER.map((category) => ({
    category,
    devices: devices.filter((device) => device.category === category),
  })).filter((group) => group.devices.length > 0);

  function openCreate() {
    setEditing(null);
    setShowForm(true);
  }

  function openEdit(device: SnmpDevice) {
    setEditing(device);
    setShowForm(true);
  }

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ['snmp'] });
  }

  async function pollNow(device: SnmpDevice) {
    setPollingId(device.id);
    try {
      const { status } = await api.pollSnmpDevice(device.id);
      await refresh();
      toast[status.state === 'ok' ? 'success' : 'error'](
        status.state === 'ok'
          ? `${device.name} answered in ${status.latencyMs}ms`
          : `${device.name}: ${status.error ?? 'no answer'}`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not reach the device');
    } finally {
      setPollingId(null);
    }
  }

  async function remove(device: SnmpDevice) {
    try {
      await api.deleteSnmpDevice(device.id);
      await refresh();
      setRemovingId(null);
      toast.success(`${device.name} removed`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the device');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="SNMP Monitoring"
        description="Devices this server polls over SNMP, and the MIB objects it collects from them."
        actions={
          canEdit ? (
            <Button onClick={openCreate} disabled={showForm && !editing}>
              <Plus />
              Add device
            </Button>
          ) : null
        }
      />

      <div className="overflow-x-auto pb-1" aria-label="Device health summary" aria-live="polite">
        <div className="grid min-w-[42rem] grid-cols-4 gap-3">
          <SummaryMetric label="Total devices" value={data ? devices.length : null} icon={Activity} tone="neutral" />
          <SummaryMetric label="Healthy" value={data ? counts.ok : null} icon={CircleCheckBig} tone="ok" />
          <SummaryMetric label="Down" value={data ? counts.down : null} icon={CircleX} tone="critical" />
          <SummaryMetric label="Awaiting data" value={data ? counts.unknown : null} icon={Clock3} tone="unknown" />
        </div>
      </div>

      {data && !data.poller.running ? (
        <Alert>
          <Pause className="size-4" />
          <AlertTitle>Polling is paused</AlertTitle>
          <AlertDescription>
            SNMP monitoring is switched off, so nothing is being collected. Devices below show their last
            known state.{' '}
            <Link to="/settings#snmp-monitoring" className="text-primary underline underline-offset-4">
              Enable it in Settings
            </Link>
            .
          </AlertDescription>
        </Alert>
      ) : null}

      {showForm && canEdit ? (
        <DeviceForm
          device={editing}
          defaultVersion="2c"
          onCancel={() => setShowForm(false)}
          onSaved={async () => {
            setShowForm(false);
            await refresh();
          }}
        />
      ) : null}

      <Tabs defaultValue="devices" className="gap-0">
        <div className="border-b">
          <TabsList variant="line" aria-label="SNMP monitoring view">
            <TabsTrigger value="devices" className="px-3">
              <Router aria-hidden="true" />
              Devices
            </TabsTrigger>
            <TabsTrigger value="mibs" className="px-3">
              <Database aria-hidden="true" />
              MIB library
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="devices" className="space-y-4 pt-4">
          {data ? (
            <p className="text-right text-xs text-muted-foreground">
              {data.poller.running
                ? `Polling every ${data.poller.intervalSeconds}s · last cycle ${formatRelative(data.poller.lastRunAt)}`
                : 'Poller stopped'}
            </p>
          ) : null}

          {isLoading ? (
            <Card className="gap-0 p-6">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="mt-3 h-8 w-full" />
              <Skeleton className="mt-3 h-8 w-2/3" />
            </Card>
          ) : isError ? (
            <EmptyState
              icon="Router"
              title="Cannot load devices"
              description="The API is unavailable. Check the server and try again."
            />
          ) : devices.length === 0 ? (
            <EmptyState
              icon="Router"
              title="No devices yet"
              description="Add a switch, router or server that has an SNMP agent enabled, then choose the MIB objects to collect from it."
              action={
                canEdit ? (
                  <Button size="sm" onClick={openCreate}>
                    <Plus />
                    Add device
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Card className="gap-0 py-0">
              <Table aria-label="SNMP devices grouped by type">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Status</TableHead>
                    <TableHead>Device</TableHead>
                    <TableHead>Branch</TableHead>
                    <TableHead>Host</TableHead>
                    <TableHead>Version</TableHead>
                    <TableHead>Uptime</TableHead>
                    <TableHead className="text-right">Objects</TableHead>
                    <TableHead>Last poll</TableHead>
                    <TableHead className="pr-6 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                {categorizedDevices.map((group) => (
                  <TableBody key={group.category}>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead scope="rowgroup" colSpan={9} className="h-9 py-2 pl-6">
                        <span className="inline-flex items-center gap-2 text-xs font-semibold">
                          {CATEGORY_LABELS[group.category]}
                          <Badge
                            variant="secondary"
                            className="h-5 min-w-5 justify-center px-1.5 text-[10px]"
                            aria-label={`${group.devices.length} ${group.devices.length === 1 ? 'device' : 'devices'}`}
                          >
                            {group.devices.length}
                          </Badge>
                        </span>
                      </TableHead>
                    </TableRow>
                    {group.devices.map((device) => {
                      const status = data?.statuses[device.id];
                      const state = status?.state ?? 'unknown';
                      return (
                        <TableRow key={device.id}>
                          <TableCell className="pl-6">
                            <span className="inline-flex items-center gap-2 whitespace-nowrap">
                              <StatusDot level={STATUS_LEVEL[state]} />
                              <span className="text-muted-foreground">{STATUS_TEXT[state]}</span>
                            </span>
                          </TableCell>
                          <TableCell className="font-medium">
                            <Link to={`/snmp/${device.id}`} className="hover:underline">
                              {device.name}
                            </Link>
                            {!device.enabled ? (
                              <Badge variant="outline" className="ml-2 text-[10px]">
                                Paused
                              </Badge>
                            ) : null}
                            {status?.error ? (
                              <p className="text-xs text-muted-foreground">{status.error}</p>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {device.branchId ? (branchNames.get(device.branchId) ?? 'Unknown branch') : 'Standalone'}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {device.host}
                            {device.port === 161 ? '' : `:${device.port}`}
                          </TableCell>
                          <TableCell className="text-muted-foreground">v{device.version}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {formatUptime(status?.system.uptimeSeconds ?? null)}
                          </TableCell>
                          <TableCell className="text-right text-muted-foreground">
                            {device.objects.length || DASH}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {formatRelative(status?.lastPolledAt ?? null)}
                          </TableCell>
                          <TableCell className="pr-6 text-right">
                            {removingId === device.id ? (
                              <div className="flex items-center justify-end gap-1">
                                <span className="mr-2 text-xs text-muted-foreground">
                                  Remove this device and its objects?
                                </span>
                                <Button size="xs" variant="ghost" onClick={() => setRemovingId(null)}>
                                  Cancel
                                </Button>
                                <Button size="xs" variant="destructive" onClick={() => void remove(device)}>
                                  Remove
                                </Button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-end gap-1">
                                {canPoll ? (
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    aria-label={`Poll ${device.name} now`}
                                    disabled={pollingId === device.id}
                                    onClick={() => void pollNow(device)}
                                  >
                                    {pollingId === device.id ? (
                                      <Loader2 className="animate-spin" />
                                    ) : (
                                      <RefreshCw />
                                    )}
                                  </Button>
                                ) : null}
                                {canEdit ? (
                                  <>
                                    <Button
                                      size="icon-sm"
                                      variant="ghost"
                                      aria-label={`Edit ${device.name}`}
                                      onClick={() => openEdit(device)}
                                    >
                                      <Pencil />
                                    </Button>
                                    <Button
                                      size="icon-sm"
                                      variant="ghost"
                                      aria-label={`Remove ${device.name}`}
                                      onClick={() => setRemovingId(device.id)}
                                    >
                                      <Trash2 />
                                    </Button>
                                  </>
                                ) : null}
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                ))}
              </Table>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="mibs" className="pt-4">
          <MibLibraryPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
