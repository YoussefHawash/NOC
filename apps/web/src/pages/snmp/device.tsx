import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Plus, RefreshCw, Trash2, Wifi } from 'lucide-react';
import { toast } from 'sonner';
import type {
  SnmpDeviceDetailResponse,
  SnmpMibObjectDefinition,
  SnmpObjectInput,
  SnmpReading,
} from '@noc/shared';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/empty-state';
import { StatusDot } from '@/components/status';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useCollectorRefetchInterval } from '@/hooks/use-collector-refresh';
import { useAuth } from '@/lib/auth';
import { DeviceForm } from './device-form';
import { MibObjectTable, useMibModules } from './mib-library';
import {
  DASH,
  STATUS_LEVEL,
  STATUS_TEXT,
  formatLatency,
  formatRelative,
  formatUptime,
  formatVarbind,
  instanceOf,
} from './format';

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  );
}

/** One collected object. A walk renders every row it returned, nothing invented. */
function ReadingCell({ reading }: { reading: SnmpReading }) {
  if (!reading.ok) {
    return <span className="text-sm text-status-warn">{reading.error ?? 'No value'}</span>;
  }
  if (reading.varbinds.length === 1 && reading.mode === 'scalar') {
    return <span className="text-sm">{formatVarbind(reading.varbinds[0]!)}</span>;
  }
  return (
    <div className="max-h-40 space-y-1 overflow-auto pr-2">
      {reading.varbinds.map((varbind) => (
        <div key={varbind.oid} className="flex gap-3 text-sm">
          <span className="w-16 shrink-0 text-xs text-muted-foreground">
            .{instanceOf(reading.oid, varbind.oid)}
          </span>
          <span>{formatVarbind(varbind)}</span>
        </div>
      ))}
    </div>
  );
}

export function SnmpDevicePage() {
  const { deviceId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['snmp-device', deviceId],
    queryFn: () => api.snmpDevice(deviceId),
    refetchInterval: useCollectorRefetchInterval<SnmpDeviceDetailResponse>(),
    enabled: deviceId !== '',
  });

  const { data: mibs } = useMibModules();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<'poll' | 'test' | null>(null);
  const [moduleId, setModuleId] = useState<string>('');
  const [manual, setManual] = useState<{ label: string; oid: string; mode: 'scalar' | 'walk' }>({
    label: '',
    oid: '',
    mode: 'scalar',
  });
  const canEdit = can('admin');
  const canPoll = can('operator');

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['snmp-device', deviceId] }),
      queryClient.invalidateQueries({ queryKey: ['snmp'] }),
    ]);
  }

  /**
   * Asks the server to run a cycle for this device now, rather than waiting for
   * the next scheduled one. The page still renders what the store holds.
   */
  async function collectNow() {
    setBusy('poll');
    try {
      const { status } = await api.collectSnmpDevice(deviceId);
      await refresh();
      if (status.state === 'ok') toast.success(`Collected in ${status.latencyMs}ms`);
      else toast.error(status.error ?? 'The device did not answer');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Poll failed');
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy('test');
    try {
      const result = await api.testSnmpDevice(deviceId);
      if (result.ok) toast.success(result.message);
      else toast.error(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Test failed');
    } finally {
      setBusy(null);
    }
  }

  async function addObject(input: SnmpObjectInput) {
    try {
      await api.addSnmpObject(deviceId, input);
      await refresh();
      toast.success(`Now collecting ${input.label}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add the object');
    }
  }

  async function addFromMib(definition: SnmpMibObjectDefinition) {
    await addObject({
      label: definition.name,
      oid: definition.oid,
      mode: definition.mode,
      module: definition.module,
      name: definition.name,
      description: definition.description,
    });
  }

  async function addStarterSet() {
    try {
      const { objects } = await api.snmpStarterObjects();
      for (const object of objects) await api.addSnmpObject(deviceId, object);
      await refresh();
      toast.success(`Added ${objects.length} standard objects`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add the starter set');
    }
  }

  async function submitManual(event: FormEvent) {
    event.preventDefault();
    if (!manual.label.trim() || !manual.oid.trim()) return;
    await addObject({ label: manual.label.trim(), oid: manual.oid.trim(), mode: manual.mode });
    setManual({ label: '', oid: '', mode: 'scalar' });
  }

  async function removeObject(objectId: string, label: string) {
    try {
      await api.removeSnmpObject(deviceId, objectId);
      await refresh();
      toast.success(`Stopped collecting ${label}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the object');
    }
  }

  async function removeDevice() {
    try {
      await api.deleteSnmpDevice(deviceId);
      await queryClient.invalidateQueries({ queryKey: ['snmp'] });
      toast.success('Device removed');
      navigate('/snmp');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the device');
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Device" />
        <EmptyState
          icon="Router"
          title="Device not found"
          description="It may have been removed. Go back to the device list to check."
          action={
            <Button size="sm" asChild>
              <Link to="/snmp">Back to SNMP Monitoring</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const { device, status } = data;
  const addedOids = new Set(device.objects.map((object) => object.oid));

  return (
    <div className="space-y-6">
      <Link
        to="/snmp"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        SNMP Monitoring
      </Link>

      <PageHeader
        title={device.name}
        description={`${device.host}:${device.port} · SNMP v${device.version}${device.description ? ` · ${device.description}` : ''}`}
        actions={
          <>
            {canPoll ? (
              <>
                <Button variant="outline" onClick={() => void test()} disabled={busy !== null}>
                  {busy === 'test' ? <Loader2 className="animate-spin" /> : <Wifi />}
                  Test
                </Button>
                <Button onClick={() => void collectNow()} disabled={busy !== null}>
                  {busy === 'poll' ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                  Poll now
                </Button>
              </>
            ) : null}
            {canEdit ? (
              <Button variant="outline" onClick={() => setEditing((value) => !value)}>
                {editing ? 'Close' : 'Edit'}
              </Button>
            ) : null}
          </>
        }
      />

      {!device.enabled ? (
        <Alert>
          <AlertTitle>Scheduled polling is off for this device</AlertTitle>
          <AlertDescription>
            Values below are whatever the last poll returned. Turn polling back on by editing the device.
          </AlertDescription>
        </Alert>
      ) : null}

      {editing && canEdit ? (
        <DeviceForm
          device={device}
          defaultVersion={device.version}
          onCancel={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await refresh();
          }}
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            <span className="inline-flex items-center gap-2">
              <StatusDot level={STATUS_LEVEL[status.state]} />
              {STATUS_TEXT[status.state]}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {status.error ? (
            <p className="text-sm text-status-warn">
              {status.error}
              {status.consecutiveFailures > 1 ? ` (${status.consecutiveFailures} polls in a row)` : ''}
            </p>
          ) : null}
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Detail label="Last poll" value={formatRelative(status.lastPolledAt)} />
            <Detail label="Round trip" value={formatLatency(status.latencyMs)} />
            <Detail label="Agent uptime" value={formatUptime(status.system.uptimeSeconds)} />
            <Detail label="Last successful poll" value={formatRelative(status.lastOkAt)} />
            <Detail label="System name" value={status.system.name ?? DASH} />
            <Detail label="Location" value={status.system.location ?? DASH} />
            <Detail label="Contact" value={status.system.contact ?? DASH} />
            <Detail label="Description" value={status.system.descr ?? DASH} />
          </dl>
        </CardContent>
      </Card>

      <Card className="gap-0 py-0">
        <CardHeader className="border-b py-4">
          <CardTitle className="text-base">Collected objects</CardTitle>
        </CardHeader>
        {device.objects.length === 0 ? (
          <CardContent className="py-10">
            <EmptyState
              className="border-0"
              icon="Database"
              title="Nothing is being collected yet"
              description="Pick objects from a MIB module below, or start with the standard system and interface set that every SNMP agent implements."
              action={
                canEdit ? (
                  <Button size="sm" onClick={() => void addStarterSet()}>
                    <Plus />
                    Add standard set
                  </Button>
                ) : undefined
              }
            />
          </CardContent>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Object</TableHead>
                <TableHead>OID</TableHead>
                <TableHead>Latest value</TableHead>
                {canEdit ? <TableHead className="pr-6 text-right">Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {device.objects.map((object) => {
                const reading = status.readings.find((item) => item.objectId === object.id);
                return (
                  <TableRow key={object.id}>
                    <TableCell className="pl-6 align-top font-medium">
                      {object.label}
                      <p className="text-xs text-muted-foreground">
                        {object.module ? `${object.module} · ` : ''}
                        {object.mode === 'walk' ? 'table walk' : 'single value'}
                      </p>
                    </TableCell>
                    <TableCell className="align-top text-muted-foreground">{object.oid}</TableCell>
                    <TableCell className="align-top">
                      {reading ? (
                        <ReadingCell reading={reading} />
                      ) : (
                        <span className="text-sm text-muted-foreground">{DASH}</span>
                      )}
                    </TableCell>
                    {canEdit ? (
                      <TableCell className="pr-6 text-right align-top">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Stop collecting ${object.label}`}
                          onClick={() => void removeObject(object.id, object.label)}
                        >
                          <Trash2 />
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add objects to collect</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <Label htmlFor="mib-module">From a MIB module</Label>
              <Select value={moduleId} onValueChange={setModuleId}>
                <SelectTrigger id="mib-module" className="w-full sm:w-96">
                  <SelectValue placeholder="Choose a MIB module" />
                </SelectTrigger>
                <SelectContent>
                  {(mibs?.modules ?? []).map((module) => (
                    <SelectItem key={module.id} value={module.id}>
                      {module.name} ({module.objectCount})
                      {module.builtIn ? '' : ' · uploaded'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {moduleId ? (
                <MibObjectTable
                  moduleId={moduleId}
                  addedOids={addedOids}
                  onAdd={(definition) => void addFromMib(definition)}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Upload a vendor MIB in the MIB library tab to make its objects selectable here.
                </p>
              )}
            </div>

            <form className="grid gap-4 sm:grid-cols-4" onSubmit={(event) => void submitManual(event)}>
              <div className="space-y-2 sm:col-span-1">
                <Label htmlFor="manual-label">Or add an OID directly</Label>
                <Input
                  id="manual-label"
                  value={manual.label}
                  maxLength={120}
                  placeholder="Label, e.g. CPU load"
                  onChange={(event) => setManual({ ...manual, label: event.target.value })}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="manual-oid">OID</Label>
                <Input
                  id="manual-oid"
                  value={manual.oid}
                  placeholder="1.3.6.1.4.1.9.9.109.1.1.1.1.6"
                  onChange={(event) => setManual({ ...manual, oid: event.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="manual-mode">Collection</Label>
                <div className="flex gap-2">
                  <Select
                    value={manual.mode}
                    onValueChange={(value) => setManual({ ...manual, mode: value === 'walk' ? 'walk' : 'scalar' })}
                  >
                    <SelectTrigger id="manual-mode" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="scalar">Single value</SelectItem>
                      <SelectItem value="walk">Table walk</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button type="submit" disabled={!manual.label.trim() || !manual.oid.trim()}>
                    Add
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Danger zone</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              Removing {device.name} deletes its stored credentials and its {device.objects.length} collected
              object{device.objects.length === 1 ? '' : 's'}. Historical values are not kept anywhere else.
            </p>
            <RemoveDeviceButton name={device.name} onConfirm={() => void removeDevice()} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function RemoveDeviceButton({ name, onConfirm }: { name: string; onConfirm: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button variant="outline" onClick={() => setConfirming(true)}>
        <Trash2 />
        Remove device
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Badge variant="outline">Remove {name}?</Badge>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
      <Button variant="destructive" size="sm" onClick={onConfirm}>
        Remove
      </Button>
    </div>
  );
}
