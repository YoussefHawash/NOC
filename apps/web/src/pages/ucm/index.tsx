/**
 * THESIS: Each UCM is a self-contained operational card; the extension estate gets a separate focused register.
 * OWN-WORLD: The portal's dark-first quiet surfaces, semantic status pips, dense tables, and restrained blue controls.
 * STORY: Scan online state, system identity, extension totals, trunks, and linked tunnels per UCM.
 * FIRST VIEWPORT: Title and controls lead directly into wide, information-dense UCM cards.
 * FORM: Wide status cards adapted from the supplied UCM reference; extensions live in a separate feature.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Cable,
  Loader2,
  Pencil,
  PhoneCall,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import type {
  SnmpAuthProtocol,
  SnmpPrivProtocol,
  SnmpSecurityLevel,
  SnmpVersion,
  TunnelWatchdogState,
  UcmAppliance,
  UcmApplianceInput,
  UcmApplianceStatus,
  UcmFleetResponse,
  UcmReachability,
} from '@noc/shared';
import { SNMP_AUTH_PROTOCOLS, SNMP_PRIV_PROTOCOLS } from '@noc/shared';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/layout/page-header';
import { StatusDot, type StatusLevel } from '@/components/status';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { useCollectorRefetchInterval } from '@/hooks/use-collector-refresh';
import { useAuth } from '@/lib/auth';

const EMPTY_DRAFT: UcmApplianceInput = {
  name: '',
  host: '',
  port: 161,
  version: '2c',
  community: '',
  securityName: '',
  securityLevel: 'authPriv',
  authProtocol: 'sha',
  authKey: '',
  privProtocol: 'aes',
  privKey: '',
  branchId: null,
  enabled: true,
};

export function UcmPage() {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const fleet = useQuery({
    queryKey: ['ucm'],
    queryFn: api.ucmFleet,
    refetchInterval: useCollectorRefetchInterval<UcmFleetResponse>(),
  });
  const branches = useQuery({ queryKey: ['branches'], queryFn: api.branches });
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<UcmApplianceInput>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const canEdit = can('admin');
  const canPoll = can('operator');
  const editingAppliance = fleet.data?.appliances.find((appliance) => appliance.id === editingId);

  const branchNames = useMemo(
    () => Object.fromEntries((branches.data?.branches ?? []).map((branch) => [branch.id, branch.name])),
    [branches.data?.branches],
  );
  function openCreate() {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setShowForm(true);
  }

  function openEdit(appliance: UcmAppliance) {
    setEditingId(appliance.id);
    setDraft({
      name: appliance.name,
      host: appliance.host,
      port: appliance.port,
      version: appliance.version,
      community: '',
      securityName: appliance.securityName ?? '',
      securityLevel: appliance.securityLevel ?? 'authPriv',
      authProtocol: appliance.authProtocol ?? 'sha',
      authKey: '',
      privProtocol: appliance.privProtocol ?? 'aes',
      privKey: '',
      branchId: appliance.branchId,
      enabled: appliance.enabled,
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.name.trim() || !draft.host.trim()) return;
    setSaving(true);
    try {
      if (editingId) {
        await api.updateUcm(editingId, draft);
        toast.success('UCM updated; a fresh status check is starting');
      } else {
        await api.createUcm(draft);
        toast.success('UCM added; the first status check is starting');
      }
      await queryClient.invalidateQueries({ queryKey: ['ucm'] });
      closeForm();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the UCM');
    } finally {
      setSaving(false);
    }
  }

  /** Asks the server to refresh this UCM now instead of waiting for the cycle. */
  async function collectNow(appliance: UcmAppliance) {
    setPollingId(appliance.id);
    try {
      await api.collectUcm(appliance.id);
      toast.success(`UCM collection queued; ${appliance.name} will update from stored results`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not refresh the UCM');
    } finally {
      setPollingId(null);
    }
  }

  async function remove(appliance: UcmAppliance) {
    try {
      await api.deleteUcm(appliance.id);
      await queryClient.invalidateQueries({ queryKey: ['ucm'] });
      setRemovingId(null);
      toast.success(`${appliance.name} removed`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the UCM');
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="UCM Fleet"
        description="Read-only Grandstream PBX health, calls, extensions, trunks, and network state collected over SNMP."
        actions={
          <>
            <Button
              variant="outline"
              size="icon"
              aria-label="Refresh UCM fleet"
              disabled={fleet.isFetching}
              onClick={() => void fleet.refetch()}
            >
              <RefreshCw className={fleet.isFetching ? 'animate-spin' : ''} />
            </Button>
            {canEdit ? <Button onClick={openCreate}><Plus /> Add UCM</Button> : null}
          </>
        }
      />

      {showForm && canEdit ? (
        <Card>
          <form onSubmit={(event) => void submit(event)}>
            <CardHeader>
              <CardTitle className="text-base">{editingId ? 'Edit UCM connection' : 'Add UCM connection'}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <Field label="Display name" htmlFor="ucm-name">
                <Input
                  id="ucm-name"
                  value={draft.name}
                  required
                  autoFocus
                  maxLength={100}
                  placeholder="Cairo HQ UCM"
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
              </Field>
              <Field label="SNMP host" htmlFor="ucm-host" help="Hostname or IP address of the UCM SNMP agent.">
                <Input
                  id="ucm-host"
                  value={draft.host}
                  required
                  placeholder="10.20.0.5"
                  onChange={(event) => setDraft({ ...draft, host: event.target.value })}
                />
              </Field>
              <Field label="Branch" htmlFor="ucm-branch">
                <Select value={draft.branchId ?? 'none'} onValueChange={(value) => setDraft({ ...draft, branchId: value === 'none' ? null : value })}>
                  <SelectTrigger id="ucm-branch" className="w-full"><SelectValue placeholder="No branch" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No branch</SelectItem>
                    {(branches.data?.branches ?? []).map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="SNMP version" htmlFor="ucm-version">
                <Select value={draft.version ?? '2c'} onValueChange={(version) => setDraft({ ...draft, version: version as SnmpVersion })}>
                  <SelectTrigger id="ucm-version" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">v1</SelectItem>
                    <SelectItem value="2c">v2c</SelectItem>
                    <SelectItem value="3">v3 (authenticated)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="SNMP port" htmlFor="ucm-port">
                <Input
                  id="ucm-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={draft.port ?? 161}
                  required
                  onChange={(event) => setDraft({ ...draft, port: Number(event.target.value) || 161 })}
                />
              </Field>
              {(draft.version ?? '2c') !== '3' ? <Field
                label={editingId ? 'Community string (blank keeps stored)' : 'Community string'}
                htmlFor="ucm-community"
                help="Stored encrypted and never returned to the browser."
              >
                <Input
                  id="ucm-community"
                  type="password"
                  value={draft.community ?? ''}
                  required={!editingAppliance?.hasCommunity}
                  autoComplete="new-password"
                  placeholder={editingId ? 'Stored community unchanged' : 'Enter community string'}
                  onChange={(event) => setDraft({ ...draft, community: event.target.value })}
                />
              </Field> : <>
                <Field label="Security name" htmlFor="ucm-security-name">
                  <Input id="ucm-security-name" value={draft.securityName ?? ''} required placeholder="noc-monitor" onChange={(event) => setDraft({ ...draft, securityName: event.target.value })} />
                </Field>
                <Field label="Security level" htmlFor="ucm-security-level">
                  <Select value={draft.securityLevel ?? 'authPriv'} onValueChange={(securityLevel) => setDraft({ ...draft, securityLevel: securityLevel as SnmpSecurityLevel })}>
                    <SelectTrigger id="ucm-security-level" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="noAuthNoPriv">No authentication or privacy</SelectItem>
                      <SelectItem value="authNoPriv">Authentication only</SelectItem>
                      <SelectItem value="authPriv">Authentication and privacy</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                {(draft.securityLevel ?? 'authPriv') !== 'noAuthNoPriv' ? <>
                  <Field label="Authentication protocol" htmlFor="ucm-auth-protocol">
                    <Select value={draft.authProtocol ?? 'sha'} onValueChange={(authProtocol) => setDraft({ ...draft, authProtocol: authProtocol as SnmpAuthProtocol })}>
                      <SelectTrigger id="ucm-auth-protocol" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{SNMP_AUTH_PROTOCOLS.map((protocol) => <SelectItem key={protocol} value={protocol}>{protocol.toUpperCase()}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <Field label={editingId ? 'Authentication key (blank keeps stored)' : 'Authentication key'} htmlFor="ucm-auth-key">
                    <Input id="ucm-auth-key" type="password" value={draft.authKey ?? ''} required={!editingAppliance?.hasAuthKey} autoComplete="new-password" onChange={(event) => setDraft({ ...draft, authKey: event.target.value })} />
                  </Field>
                </> : null}
                {(draft.securityLevel ?? 'authPriv') === 'authPriv' ? <>
                  <Field label="Privacy protocol" htmlFor="ucm-priv-protocol">
                    <Select value={draft.privProtocol ?? 'aes'} onValueChange={(privProtocol) => setDraft({ ...draft, privProtocol: privProtocol as SnmpPrivProtocol })}>
                      <SelectTrigger id="ucm-priv-protocol" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{SNMP_PRIV_PROTOCOLS.map((protocol) => <SelectItem key={protocol} value={protocol}>{protocol.toUpperCase()}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <Field label={editingId ? 'Privacy key (blank keeps stored)' : 'Privacy key'} htmlFor="ucm-priv-key">
                    <Input id="ucm-priv-key" type="password" value={draft.privKey ?? ''} required={!editingAppliance?.hasPrivKey} autoComplete="new-password" onChange={(event) => setDraft({ ...draft, privKey: event.target.value })} />
                  </Field>
                </> : null}
              </>}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1 md:pt-7">
                <ToggleField
                  id="ucm-enabled"
                  label="Monitoring on"
                  checked={draft.enabled ?? true}
                  onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
                />
              </div>
            </CardContent>
            <CardFooter className="justify-between gap-3 border-t">
              <p className="text-xs text-muted-foreground">Monitoring is read-only. A future UCM control module can add HTTPS credentials without changing this SNMP connection.</p>
              <div className="flex shrink-0 gap-2">
                <Button type="button" variant="ghost" disabled={saving} onClick={closeForm}>Cancel</Button>
                <Button type="submit" disabled={saving || !draft.name.trim() || !draft.host.trim()}>
                  {saving ? <Loader2 className="animate-spin" /> : null}
                  {editingId ? 'Save changes' : 'Add UCM'}
                </Button>
              </div>
            </CardFooter>
          </form>
        </Card>
      ) : null}

      {fleet.data && !fleet.data.poller.running ? (
        <Alert>
          <PhoneCall className="size-4" />
          <AlertTitle>{fleet.data.poller.executionMode === 'on_demand' ? 'UCM runs on demand' : 'Scheduled UCM polling is paused'}</AlertTitle>
          <AlertDescription>Saved UCMs and their last successful status remain visible.</AlertDescription>
        </Alert>
      ) : null}

      {fleet.isLoading ? (
        <div className="flex items-center justify-center py-24"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
      ) : fleet.isError ? (
        <EmptyState icon="PhoneCall" title="Cannot load the UCM fleet" description="The UCM service is unavailable. Check the API server and try again." />
      ) : !fleet.data?.appliances.length ? (
        <EmptyState
          icon="PhoneCall"
          title="No UCMs are configured"
          description="Add the first Grandstream UCM SNMP connection. Status and extension data will appear after the first successful poll."
          action={canEdit ? <Button size="sm" onClick={openCreate}><Plus /> Add first UCM</Button> : undefined}
        />
      ) : (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              <span><strong className="font-semibold">{fleet.data.appliances.length}</strong> <span className="text-muted-foreground">UCMs</span></span>
              <span className="inline-flex items-center gap-2"><StatusDot level={fleet.data.appliances.every((item) => fleet.data.statuses[item.id]?.state === 'online') ? 'ok' : fleet.data.appliances.some((item) => fleet.data.statuses[item.id]?.state === 'online') ? 'warn' : 'critical'} /><strong className="font-semibold">{fleet.data.appliances.filter((item) => fleet.data.statuses[item.id]?.state === 'online').length}</strong> <span className="text-muted-foreground">online</span></span>
              <span className="ml-auto text-xs text-muted-foreground">{fleet.data.poller.running ? `Refreshes every ${fleet.data.poller.intervalSeconds}s` : 'On demand'}</span>
            </div>

            <div className="space-y-5">
              {fleet.data.appliances.map((appliance) => {
                const status = fleet.data.statuses[appliance.id];
                if (!status) return null;
                const extensions = fleet.data.extensions[appliance.id];
                const linkedTunnels = fleet.data.tunnels.filter((tunnel) => appliance.branchId && tunnel.branchId === appliance.branchId);
                const reachableTunnels = linkedTunnels.filter((tunnel) => fleet.data.tunnelStatuses[tunnel.id]?.state === 'up').length;
                return (
                  <Card key={appliance.id} className={`gap-0 overflow-hidden py-0 ${cardBorder(status.state)}`}>
                    <CardHeader className={`grid-cols-[minmax(0,1fr)_auto] grid-rows-1 items-center gap-4 border-b px-5 py-3 ${cardHeader(status.state)}`}>
                      <div className="flex min-w-0 flex-wrap items-center gap-3">
                        <UcmStatusPill state={status.state} />
                        <CardTitle className="text-base">{appliance.name}</CardTitle>
                        <span className="truncate font-mono text-xs text-muted-foreground">{appliance.host}:{appliance.port} · SNMPv{appliance.version}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {status.model ? <span className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">{status.model}</span> : null}
                        {canPoll ? <Button size="icon-sm" variant="ghost" aria-label={`Refresh ${appliance.name}`} disabled={pollingId === appliance.id || !appliance.enabled} onClick={() => void collectNow(appliance)}><RefreshCw className={pollingId === appliance.id ? 'animate-spin' : ''} /></Button> : null}
                        {canEdit ? <Button size="icon-sm" variant="ghost" aria-label={`Edit ${appliance.name}`} onClick={() => openEdit(appliance)}><Pencil /></Button> : null}
                      </div>
                    </CardHeader>
                    <CardContent className="grid gap-6 px-5 py-5 md:grid-cols-2 xl:grid-cols-3">
                      <CardSection title="System info">
                        <InfoRow label="Hostname" value={status.hostName ?? '—'} mono />
                        <InfoRow label="Model" value={status.model ?? 'Not reported'} />
                        <InfoRow label="Hardware" value={status.hardwareVersion ?? '—'} mono />
                        <InfoRow label="Firmware" value={status.firmwareVersion ?? '—'} mono />
                        <InfoRow label="Uptime" value={status.uptime ?? '—'} mono />
                        <InfoRow label="Serial" value={status.serialNumber ?? '—'} mono />
                        <InfoRow label="Asterisk" value={status.asteriskStatus ?? '—'} />
                      </CardSection>
                      <CardSection title="Resources & calls">
                        <InfoRow label="CPU" value={status.averageCpuLoad ?? '—'} />
                        <InfoRow label="Memory" value={status.memoryUsage ?? '—'} />
                        <InfoRow label="Disk" value={status.diskUsage ?? '—'} />
                        <CountRow value={status.calls?.concurrent ?? null} label="Concurrent calls" level={status.calls?.concurrent ? 'warn' : 'ok'} />
                        <CountRow value={status.calls?.total ?? null} label="Total calls" />
                        <CountRow value={status.calls?.failed ?? null} label="Failed calls" />
                      </CardSection>
                      <CardSection title="Extensions">
                        <CountRow value={extensions?.total ?? 0} label="Total" />
                        <CountRow value={extensions?.idle ?? 0} label="Idle" level="ok" />
                        <CountRow value={extensions?.inUse ?? 0} label="In call" level={extensions?.inUse ? 'warn' : 'ok'} />
                        <CountRow value={extensions?.ringing ?? 0} label="Ringing" level={extensions?.ringing ? 'warn' : 'ok'} />
                        <CountRow value={extensions?.unavailable ?? 0} label="Unavailable" level={extensions?.unavailable ? 'critical' : 'ok'} />
                        <Button asChild variant="link" className="mt-2 h-auto px-0 text-xs"><Link to="/extensions">View extension list</Link></Button>
                      </CardSection>
                      <CardSection title="PBX trunks">
                        <CountRow value={status.trunks.length} label="Configured" />
                        <div className="mt-3"><TrunkList status={status} /></div>
                      </CardSection>
                      <CardSection title="Network">
                        <InfoRow label="LAN" value={status.lan?.ipAddress ?? '—'} mono />
                        <InfoRow label="LAN state" value={status.lan?.status ?? '—'} />
                        <InfoRow label="WAN" value={status.wan?.ipAddress ?? '—'} mono />
                        <InfoRow label="WAN state" value={status.wan?.status ?? '—'} />
                        <InfoRow label="Attacks" value={status.attacks ? String(status.attacks.length) : '—'} mono />
                      </CardSection>
                      <CardSection title="Branch tunnels">
                        <div className="mb-3 flex gap-4">
                          <CountRow value={linkedTunnels.length} label="Total" />
                          <CountRow value={reachableTunnels} label="Reachable" level={reachableTunnels === linkedTunnels.length && linkedTunnels.length ? 'ok' : 'warn'} />
                        </div>
                        {linkedTunnels.length ? (
                          <div className="space-y-2">
                            {linkedTunnels.map((tunnel) => {
                              const tunnelStatus = fleet.data.tunnelStatuses[tunnel.id];
                              return <div key={tunnel.id} className="flex items-center justify-between gap-3 rounded-md bg-muted/60 px-3 py-2 text-xs"><span className="inline-flex items-center gap-2"><StatusDot level={tunnelLevel(tunnelStatus?.state ?? 'unknown')} />{tunnel.name}</span><span className="font-mono text-muted-foreground">{tunnel.firewallIp}</span></div>;
                            })}
                          </div>
                        ) : <p className="text-xs text-muted-foreground">No Tunnel Watchdog entry is linked to {appliance.branchId ? (branchNames[appliance.branchId] ?? 'this branch') : 'this UCM'}.</p>}
                      </CardSection>
                    </CardContent>
                    <CardFooter className="min-h-11 justify-between border-t px-5 py-2">
                      <div className="text-xs text-muted-foreground">
                        {status.error ? <span className="text-status-critical">{status.error}</span> : <>Last checked {relativeTime(status.lastCheckedAt)}{status.latencyMs != null ? ` · ${status.latencyMs} ms` : ''}</>}
                      </div>
                      {canEdit ? (
                        removingId === appliance.id ? <div className="flex items-center gap-1"><span className="mr-1 text-xs text-muted-foreground">Remove this UCM?</span><Button size="xs" variant="ghost" onClick={() => setRemovingId(null)}>Cancel</Button><Button size="xs" variant="destructive" onClick={() => void remove(appliance)}>Remove</Button></div>
                          : <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setRemovingId(appliance.id)}><Trash2 /> Remove</Button>
                      ) : null}
                    </CardFooter>
                  </Card>
                );
              })}
            </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, htmlFor, help, children }: { label: string; htmlFor: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}

function ToggleField({ id, label, checked, onCheckedChange }: { id: string; label: string; checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  return <div className="flex items-center gap-2"><Switch id={id} checked={checked} onCheckedChange={onCheckedChange} /><Label htmlFor={id}>{label}</Label></div>;
}

function CardSection({ title, children }: { title: string; children: React.ReactNode }) {
  return <section><h3 className="mb-3 text-sm font-semibold text-foreground">{title}</h3><div className="space-y-2">{children}</div></section>;
}

function InfoRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div className="grid grid-cols-[5rem_1fr] gap-3 text-sm"><span className="text-muted-foreground">{label}</span><span className={mono ? 'font-mono text-xs' : ''}>{value}</span></div>;
}

function CountRow({ value, label, level }: { value: number | null; label: string; level?: StatusLevel }) {
  const color = level === 'ok' ? 'bg-status-ok text-white' : level === 'critical' ? 'bg-status-critical text-white' : level === 'warn' ? 'bg-status-warn text-background' : 'bg-muted text-foreground';
  return <div className="flex items-center gap-2 text-sm"><span className={`inline-flex min-w-11 justify-center rounded-md px-2 py-0.5 font-semibold tabular-nums ${color}`}>{value ?? '—'}</span><span>{label}</span></div>;
}

function UcmStatusPill({ state }: { state: UcmReachability }) {
  const data: Record<UcmReachability, { label: string; className: string }> = {
    online: { label: 'Online', className: 'bg-status-ok text-white' },
    offline: { label: 'Offline', className: 'bg-status-critical text-white' },
    unknown: { label: 'Awaiting check', className: 'bg-status-unknown text-white' },
    disabled: { label: 'Monitoring off', className: 'bg-status-maintenance text-white' },
  };
  return <span className={`inline-flex items-center gap-2 rounded-md px-2.5 py-1 text-xs font-semibold ${data[state].className}`}><span className="size-2 rounded-full bg-white" />{data[state].label}</span>;
}

function cardBorder(state: UcmReachability): string {
  if (state === 'online') return 'border-status-ok/70';
  if (state === 'offline') return 'border-status-critical/70';
  if (state === 'disabled') return 'border-status-maintenance/60';
  return 'border-status-unknown/60';
}

function cardHeader(state: UcmReachability): string {
  if (state === 'online') return 'bg-status-ok/5';
  if (state === 'offline') return 'bg-status-critical/5';
  if (state === 'disabled') return 'bg-status-maintenance/5';
  return 'bg-muted/40';
}

function TrunkList({ status }: { status: UcmApplianceStatus }) {
  if (!status.trunks.length) return <span className="text-xs text-muted-foreground">No SIP trunks</span>;
  return (
    <div className="space-y-1.5">
      {status.trunks.slice(0, 3).map((trunk) => <div key={trunk.id} className="flex items-center justify-between gap-2 text-xs"><span className="inline-flex items-center gap-2"><Cable className="size-3.5 text-muted-foreground" />{trunk.name}</span><span className="text-muted-foreground">{trunk.status ?? 'Unknown'}</span></div>)}
      {status.trunks.length > 3 ? <p className="text-xs text-muted-foreground">+{status.trunks.length - 3} more</p> : null}
    </div>
  );
}

function tunnelLevel(state: TunnelWatchdogState): StatusLevel {
  if (state === 'up') return 'ok';
  if (state === 'degraded') return 'warn';
  if (state === 'down') return 'critical';
  if (state === 'paused') return 'maintenance';
  return 'unknown';
}

function relativeTime(value: string | null): string {
  if (!value) return 'Not checked';
  const elapsed = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return new Date(value).toLocaleString();
  if (elapsed < 60_000) return 'Just now';
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  return new Date(value).toLocaleString();
}
