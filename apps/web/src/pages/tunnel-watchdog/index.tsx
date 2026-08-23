/**
 * THESIS: Reachability history is a continuous operational strip, not a decorative dashboard.
 * OWN-WORLD: The portal's quiet cards, semantic status colors, tabular measures, and compact controls.
 * STORY: See every firewall and carried target now, expand to seven days, then correct coverage in place.
 * FIRST VIEWPORT: Page header and actions above dense tunnel cards; each card leads with live state and 24h history.
 * FORM: Compact fleet ledger, chosen directly from the supplied reference; no concept seed was needed.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Loader2, Maximize2, Minimize2, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import type {
  TunnelProbe,
  TunnelProbeInput,
  TunnelWatchdog,
  TunnelWatchdogInput,
  TunnelWatchdogResponse,
} from '@noc/shared';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/empty-state';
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
import { HistoryView } from './history-view';
import { LiveView } from './live-view';
import { ProbeEditor } from './probe-editor';

const EMPTY_DRAFT: TunnelWatchdogInput = { name: '', firewallIp: '', branchId: null, enabled: true };
const EMPTY_PROBE_DRAFT: TunnelProbeInput = {
  name: '',
  target: '',
  protocol: 'icmp',
  port: null,
  enabled: true,
};

export function TunnelWatchdogPage() {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const [expanded, setExpanded] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<TunnelWatchdogInput>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [probeEditor, setProbeEditor] = useState<{ tunnelId: string; probeId: string | null } | null>(null);
  const [probeDraft, setProbeDraft] = useState<TunnelProbeInput>(EMPTY_PROBE_DRAFT);
  const [savingProbe, setSavingProbe] = useState(false);
  const [removingProbeId, setRemovingProbeId] = useState<string | null>(null);
  const watchdog = useQuery({
    queryKey: ['tunnel-watchdog'],
    queryFn: api.tunnelWatchdog,
    refetchInterval: useCollectorRefetchInterval<TunnelWatchdogResponse>(),
  });
  const branches = useQuery({ queryKey: ['branches'], queryFn: api.branches });
  const canEdit = can('admin');
  const branchNames = useMemo(
    () => Object.fromEntries((branches.data?.branches ?? []).map((branch) => [branch.id, branch.name])),
    [branches.data?.branches],
  );

  function openCreate() {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setShowForm(true);
  }

  function openEdit(tunnel: TunnelWatchdog) {
    setEditingId(tunnel.id);
    setDraft({ name: tunnel.name, firewallIp: tunnel.firewallIp, branchId: tunnel.branchId, enabled: tunnel.enabled });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openAddProbe(tunnel: TunnelWatchdog) {
    setProbeEditor({ tunnelId: tunnel.id, probeId: null });
    setProbeDraft(EMPTY_PROBE_DRAFT);
    setRemovingProbeId(null);
  }

  function openEditProbe(tunnel: TunnelWatchdog, probe: TunnelProbe) {
    setProbeEditor({ tunnelId: tunnel.id, probeId: probe.id });
    setProbeDraft({
      name: probe.name,
      target: probe.target,
      protocol: probe.protocol,
      port: probe.port,
      enabled: probe.enabled,
    });
    setRemovingProbeId(null);
  }

  function closeProbeEditor() {
    setProbeEditor(null);
    setProbeDraft(EMPTY_PROBE_DRAFT);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.name.trim() || !draft.firewallIp.trim()) return;
    setSaving(true);
    try {
      if (editingId) {
        await api.updateTunnel(editingId, draft);
        toast.success('Tunnel updated');
      } else {
        await api.createTunnel(draft);
        toast.success('Tunnel added; the first server ping is starting');
      }
      await queryClient.invalidateQueries({ queryKey: ['tunnel-watchdog'] });
      closeForm();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the tunnel');
    } finally {
      setSaving(false);
    }
  }

  /** Asks the server to run this tunnel's checks now instead of waiting. */
  async function collectNow(tunnel: TunnelWatchdog) {
    setPollingId(tunnel.id);
    try {
      await api.collectTunnel(tunnel.id);
      toast.success(`Tunnel checks queued; ${tunnel.name} will update from stored results`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not ping the firewall');
    } finally {
      setPollingId(null);
    }
  }

  async function toggle(tunnel: TunnelWatchdog) {
    try {
      await api.updateTunnel(tunnel.id, {
        name: tunnel.name,
        firewallIp: tunnel.firewallIp,
        branchId: tunnel.branchId,
        enabled: !tunnel.enabled,
      });
      await queryClient.invalidateQueries({ queryKey: ['tunnel-watchdog'] });
      toast.success(tunnel.enabled ? 'Tunnel monitoring paused' : 'Tunnel monitoring resumed');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not change monitoring state');
    }
  }

  async function remove(tunnel: TunnelWatchdog) {
    try {
      await api.deleteTunnel(tunnel.id);
      await queryClient.invalidateQueries({ queryKey: ['tunnel-watchdog'] });
      setRemovingId(null);
      toast.success(`${tunnel.name} and its history were removed`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the tunnel');
    }
  }

  async function submitProbe(event: FormEvent) {
    event.preventDefault();
    if (!probeEditor || !probeDraft.name.trim() || !probeDraft.target.trim()) return;
    setSavingProbe(true);
    try {
      if (probeEditor.probeId) {
        await api.updateTunnelProbe(probeEditor.tunnelId, probeEditor.probeId, probeDraft);
        toast.success('Probe updated');
      } else {
        await api.createTunnelProbe(probeEditor.tunnelId, probeDraft);
        toast.success('Probe added; the first check is starting');
      }
      await queryClient.invalidateQueries({ queryKey: ['tunnel-watchdog'] });
      closeProbeEditor();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the probe');
    } finally {
      setSavingProbe(false);
    }
  }

  async function removeProbe(tunnel: TunnelWatchdog, probe: TunnelProbe) {
    try {
      await api.deleteTunnelProbe(tunnel.id, probe.id);
      await queryClient.invalidateQueries({ queryKey: ['tunnel-watchdog'] });
      setRemovingProbeId(null);
      if (probeEditor?.probeId === probe.id) closeProbeEditor();
      toast.success(`${probe.name} probe removed`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the probe');
    }
  }

  const data = watchdog.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tunnel Watchdog"
        description="Server-side reachability for branch firewalls and the hosts or services carried through each tunnel."
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh tunnel status" disabled={watchdog.isFetching} onClick={() => void watchdog.refetch()}>
              <RefreshCw className={watchdog.isFetching ? 'animate-spin' : ''} />
            </Button>
            {data?.tunnels.length ? (
              <Button variant="outline" onClick={() => setExpanded((value) => !value)}>
                {expanded ? <Minimize2 /> : <Maximize2 />}
                {expanded ? 'Live view' : '7-day history'}
              </Button>
            ) : null}
            {canEdit ? (
              <Button onClick={openCreate} disabled={showForm && !editingId}>
                <Plus /> Add tunnel
              </Button>
            ) : null}
          </>
        }
      />

      {showForm && canEdit ? (
        <Card>
          <form onSubmit={(event) => void submit(event)}>
            <CardHeader><CardTitle className="text-base">{editingId ? 'Edit tunnel' : 'Add tunnel'}</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_auto] xl:items-end">
              <div className="space-y-2">
                <Label htmlFor="tunnel-name">Name</Label>
                <Input id="tunnel-name" value={draft.name} maxLength={80} required autoFocus placeholder="Riyadh branch" onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="firewall-ip">Firewall IP</Label>
                <Input id="firewall-ip" value={draft.firewallIp} required inputMode="decimal" placeholder="10.6.0.1" aria-describedby="firewall-ip-help" onChange={(event) => setDraft({ ...draft, firewallIp: event.target.value })} />
                <p id="firewall-ip-help" className="text-xs text-muted-foreground">Ping runs from the standalone service host, inside its network path.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="tunnel-branch">Branch (optional)</Label>
                <Select value={draft.branchId ?? 'none'} onValueChange={(value) => setDraft({ ...draft, branchId: value === 'none' ? null : value })}>
                  <SelectTrigger id="tunnel-branch" className="w-full"><SelectValue placeholder="No branch" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No branch</SelectItem>
                    {(branches.data?.branches ?? []).map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex h-9 items-center gap-2 xl:pb-0.5">
                <Switch id="tunnel-enabled" checked={draft.enabled ?? true} onCheckedChange={(enabled) => setDraft({ ...draft, enabled })} />
                <Label htmlFor="tunnel-enabled">Monitoring on</Label>
              </div>
            </CardContent>
            <CardFooter className="justify-end gap-2 border-t">
              <Button type="button" variant="ghost" disabled={saving} onClick={closeForm}>Cancel</Button>
              <Button type="submit" disabled={saving || !draft.name.trim() || !draft.firewallIp.trim()}>
                {saving ? <Loader2 className="animate-spin" /> : null}
                {editingId ? 'Save changes' : 'Add tunnel'}
              </Button>
            </CardFooter>
          </form>
        </Card>
      ) : null}

      {data && !data.poller.running ? (
        <Alert>
          <ShieldCheck className="size-4" />
          <AlertTitle>{data.poller.executionMode === 'on_demand' ? 'Tunnel checks run on demand' : 'Scheduled monitoring is paused'}</AlertTitle>
          <AlertDescription>Saved tunnels and history remain available; use Run now when you need a fresh cycle.</AlertDescription>
        </Alert>
      ) : null}

      {watchdog.isLoading ? (
        <div className="flex items-center justify-center py-20"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
      ) : watchdog.isError ? (
        <EmptyState icon="ShieldCheck" title="Cannot load tunnel status" description="The watchdog API is unavailable. Check the API server and try again." />
      ) : !data?.tunnels.length ? (
        <EmptyState
          icon="ShieldCheck"
          title="No tunnels are being watched"
          description="Add a branch firewall IP. The standalone service will ping it on schedule and build availability history from the first reply onward."
          action={canEdit ? <Button size="sm" onClick={openCreate}><Plus /> Add first tunnel</Button> : undefined}
        />
      ) : expanded ? (
        <HistoryView tunnels={data.tunnels} statuses={data.statuses} history={data.history} pollIntervalSeconds={data.poller.intervalSeconds} branchNames={branchNames} />
      ) : (
        <>
          <LiveView
            tunnels={data.tunnels}
            statuses={data.statuses}
            gatewayStatuses={data.gatewayStatuses}
            probeStatuses={data.probeStatuses}
            history={data.history}
            branchNames={branchNames}
            canEdit={canEdit}
            pollingId={pollingId}
            removingId={removingId}
            removingProbeId={removingProbeId}
            onEdit={openEdit}
            onPoll={(tunnel) => void collectNow(tunnel)}
            onToggle={(tunnel) => void toggle(tunnel)}
            onAddProbe={openAddProbe}
            onEditProbe={openEditProbe}
            onRequestRemove={setRemovingId}
            onRemove={(tunnel) => void remove(tunnel)}
            onRequestRemoveProbe={setRemovingProbeId}
            onRemoveProbe={(tunnel, probe) => void removeProbe(tunnel, probe)}
            renderProbeEditor={(tunnel) => probeEditor?.tunnelId === tunnel.id ? (
              <ProbeEditor
                tunnelName={tunnel.name}
                editing={probeEditor.probeId !== null}
                draft={probeDraft}
                saving={savingProbe}
                onDraftChange={setProbeDraft}
                onSubmit={(event) => void submitProbe(event)}
                onCancel={closeProbeEditor}
              />
            ) : null}
          />
          <Alert>
            <History className="size-4" />
            <AlertTitle>Coverage follows the probes you add</AlertTitle>
            <AlertDescription>
              A firewall check measures the tunnel endpoint. Add an ICMP host or TCP service inside each carried subnet to verify traffic through the tunnel.
            </AlertDescription>
          </Alert>
        </>
      )}
    </div>
  );
}
