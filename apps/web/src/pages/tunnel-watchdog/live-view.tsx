import type { ReactNode } from 'react';
import { Loader2, MoreHorizontal, Pause, Pencil, Play, Plus, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import type {
  TunnelHistoryBucket,
  TunnelProbe,
  TunnelProbeStatus,
  TunnelWatchdog,
  TunnelWatchdogState,
  TunnelWatchdogStatus,
} from '@noc/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { formatPercent, formatRelative, lastHours, totals } from './history';

const STATUS_COPY: Record<TunnelWatchdogState, string> = {
  up: 'Up',
  degraded: 'Degraded',
  down: 'Down',
  unknown: 'Waiting',
  paused: 'Paused',
};

const STATUS_BADGE: Record<TunnelWatchdogState, string> = {
  up: 'border-transparent bg-status-ok text-white',
  degraded: 'border-transparent bg-status-warn text-foreground',
  down: 'border-transparent bg-status-critical text-white',
  unknown: 'border-transparent bg-status-unknown text-white',
  paused: 'border-transparent bg-status-maintenance text-white',
};

const SLOT_COLOR = {
  up: 'bg-status-ok',
  degraded: 'bg-status-warn',
  down: 'bg-status-critical',
  unknown: 'bg-muted',
} as const;

interface LiveViewProps {
  tunnels: TunnelWatchdog[];
  statuses: Record<string, TunnelWatchdogStatus>;
  gatewayStatuses: Record<string, TunnelWatchdogStatus>;
  probeStatuses: Record<string, TunnelProbeStatus>;
  history: Record<string, TunnelHistoryBucket[]>;
  branchNames: Record<string, string>;
  canEdit: boolean;
  pollingId: string | null;
  removingId: string | null;
  removingProbeId: string | null;
  onEdit: (tunnel: TunnelWatchdog) => void;
  onPoll: (tunnel: TunnelWatchdog) => void;
  onToggle: (tunnel: TunnelWatchdog) => void;
  onAddProbe: (tunnel: TunnelWatchdog) => void;
  onEditProbe: (tunnel: TunnelWatchdog, probe: TunnelProbe) => void;
  onRequestRemove: (id: string | null) => void;
  onRemove: (tunnel: TunnelWatchdog) => void;
  onRequestRemoveProbe: (id: string | null) => void;
  onRemoveProbe: (tunnel: TunnelWatchdog, probe: TunnelProbe) => void;
  renderProbeEditor: (tunnel: TunnelWatchdog) => ReactNode;
}

export function LiveView({
  tunnels,
  statuses,
  gatewayStatuses,
  probeStatuses,
  history,
  branchNames,
  canEdit,
  pollingId,
  removingId,
  removingProbeId,
  onEdit,
  onPoll,
  onToggle,
  onAddProbe,
  onEditProbe,
  onRequestRemove,
  onRemove,
  onRequestRemoveProbe,
  onRemoveProbe,
  renderProbeEditor,
}: LiveViewProps) {
  return (
    <div className="space-y-4">
      {tunnels.map((tunnel) => {
        const status = statuses[tunnel.id] ?? unknownStatus(tunnel.id);
        const gateway = gatewayStatuses[tunnel.id] ?? unknownStatus(tunnel.id);
        const tunnelHistory = history[tunnel.id] ?? [];
        const strip = lastHours(tunnelHistory, 24, 72);
        const summary = totals(tunnelHistory.filter((bucket) => Date.now() - new Date(bucket.startedAt).getTime() <= 86_400_000));
        const branch = tunnel.branchId ? branchNames[tunnel.branchId] : null;
        const enabledProbes = tunnel.probes.filter((probe) => probe.enabled);
        const healthyProbes = enabledProbes.filter((probe) => probeStatuses[probe.id]?.state === 'up').length;

        return (
          <Card key={tunnel.id} className="gap-0 overflow-hidden py-0">
            <div className="flex flex-col gap-4 px-4 pt-4 pb-3 md:px-5">
              <div className="flex flex-wrap items-start gap-3">
                <StatusBadge state={status.state} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <h2 className="font-semibold">{tunnel.name}</h2>
                    <span className="font-mono text-sm text-muted-foreground">{tunnel.firewallIp}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {branch ?? 'No branch linked'}
                    {status.error ? ` · ${status.error}` : ''}
                  </p>
                </div>

                <div className="ml-auto flex items-center gap-4 text-sm text-muted-foreground">
                  <span className="hidden sm:inline">
                    {enabledProbes.length ? `${healthyProbes}/${enabledProbes.length} probes` : 'no probes'}
                  </span>
                  <span className="hidden md:inline">{gateway.latencyMs === null ? '—' : `${Math.round(gateway.latencyMs)} ms`}</span>
                  <span className="hidden lg:inline">{formatPercent(summary.availabilityPercent)} / 24h</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="icon-sm" aria-label={`Actions for ${tunnel.name}`}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem disabled={pollingId === tunnel.id || !tunnel.enabled} onClick={() => onPoll(tunnel)}>
                        {pollingId === tunnel.id ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                        Run all checks
                      </DropdownMenuItem>
                      {canEdit ? (
                        <>
                          <DropdownMenuItem onClick={() => onAddProbe(tunnel)}>
                            <Plus /> Add probe
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => onEdit(tunnel)}>
                            <Pencil /> Edit tunnel
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => onToggle(tunnel)}>
                            {tunnel.enabled ? <Pause /> : <Play />}
                            {tunnel.enabled ? 'Pause monitoring' : 'Resume monitoring'}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => onRequestRemove(tunnel.id)}>
                            <Trash2 /> Remove tunnel
                          </DropdownMenuItem>
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              <div
                className="grid h-7 gap-0.5"
                style={{ gridTemplateColumns: `repeat(${strip.length}, minmax(2px, 1fr))` }}
                aria-label={`${tunnel.name} reachability over the last 24 hours`}
              >
                {strip.map((slot) => (
                  <span
                    key={slot.start.toISOString()}
                    className={cn('rounded-[2px]', SLOT_COLOR[slot.state])}
                    title={`${slot.start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${STATUS_COPY[slot.state]}`}
                  />
                ))}
              </div>
            </div>

            <TargetRow
              state={gateway.state}
              name="Firewall gateway"
              detail={gateway.error}
              target={tunnel.firewallIp}
              protocol="ICMP"
              latencyMs={gateway.latencyMs}
              checkedAt={gateway.lastCheckedAt}
            />

            {tunnel.probes.map((probe) => {
              const probeStatus = probeStatuses[probe.id] ?? unknownProbeStatus(tunnel.id, probe.id);
              if (removingProbeId === probe.id) {
                return (
                  <div key={probe.id} className="flex flex-wrap items-center justify-end gap-2 border-t bg-muted/40 px-4 py-3 text-sm md:px-5">
                    <span className="mr-auto text-muted-foreground">Remove the {probe.name} probe?</span>
                    <Button size="sm" variant="ghost" onClick={() => onRequestRemoveProbe(null)}>Cancel</Button>
                    <Button size="sm" variant="destructive" onClick={() => onRemoveProbe(tunnel, probe)}>Remove</Button>
                  </div>
                );
              }
              return (
                <TargetRow
                  key={probe.id}
                  state={probeStatus.state}
                  name={probe.name}
                  detail={probeStatus.error}
                  target={`${probe.target}${probe.protocol === 'tcp' ? `:${probe.port}` : ''}`}
                  protocol={probe.protocol.toUpperCase()}
                  latencyMs={probeStatus.latencyMs}
                  checkedAt={probeStatus.lastCheckedAt}
                  actions={canEdit ? (
                    <div className="flex items-center justify-end gap-1">
                      <Button size="icon-xs" variant="ghost" aria-label={`Edit ${probe.name} probe`} onClick={() => onEditProbe(tunnel, probe)}><Pencil /></Button>
                      <Button size="icon-xs" variant="ghost" aria-label={`Remove ${probe.name} probe`} onClick={() => onRequestRemoveProbe(probe.id)}><Trash2 /></Button>
                    </div>
                  ) : undefined}
                />
              );
            })}

            {tunnel.probes.length === 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 text-sm text-muted-foreground md:px-5">
                <TriangleAlert className="size-4 text-status-warn" />
                <span>This tunnel only checks its firewall. Add a target behind it to verify the carried network.</span>
                {canEdit ? <Button size="xs" variant="outline" className="ml-auto" onClick={() => onAddProbe(tunnel)}><Plus /> Add probe</Button> : null}
              </div>
            ) : null}

            {renderProbeEditor(tunnel)}

            {removingId === tunnel.id ? (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-muted/40 px-4 py-3 text-sm md:px-5">
                <span className="mr-auto text-muted-foreground">Remove {tunnel.name}, its {tunnel.probes.length} probes, and saved history?</span>
                <Button size="sm" variant="ghost" onClick={() => onRequestRemove(null)}>Cancel</Button>
                <Button size="sm" variant="destructive" onClick={() => onRemove(tunnel)}>Remove</Button>
              </div>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}

function StatusBadge({ state }: { state: TunnelWatchdogState }) {
  return (
    <Badge className={cn('mt-0.5 rounded-md px-2.5 py-1', STATUS_BADGE[state])}>
      {STATUS_COPY[state]}
    </Badge>
  );
}

function TargetRow({
  state,
  name,
  detail,
  target,
  protocol,
  latencyMs,
  checkedAt,
  actions,
}: {
  state: TunnelWatchdogState;
  name: string;
  detail: string | null;
  target: string;
  protocol: string;
  latencyMs: number | null;
  checkedAt: string | null;
  actions?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-t px-4 py-3 text-sm md:grid-cols-[5.5rem_minmax(10rem,1fr)_minmax(10rem,1fr)_6rem_7rem_auto] md:px-5">
      <Badge className={cn('rounded-md px-2 py-0.5 text-[11px]', STATUS_BADGE[state])}>{STATUS_COPY[state]}</Badge>
      <div className="min-w-0">
        <p className="truncate font-medium">{name}</p>
        {detail ? <p className="truncate text-xs text-muted-foreground">{detail}</p> : null}
        <p className="truncate font-mono text-xs text-muted-foreground md:hidden">{target} · {protocol}</p>
      </div>
      <span className="hidden truncate font-mono text-xs text-primary md:block">{target}</span>
      <span className="hidden text-muted-foreground md:block">{protocol}</span>
      <span className="hidden text-muted-foreground md:block">{latencyMs === null ? '—' : `${Math.round(latencyMs)} ms`}</span>
      <div className="flex min-w-16 items-center justify-end gap-2 text-right text-muted-foreground">
        <span className={actions ? 'hidden lg:inline' : ''}>{formatRelative(checkedAt)}</span>
        {actions}
      </div>
    </div>
  );
}

function unknownStatus(tunnelId: string): TunnelWatchdogStatus {
  return {
    tunnelId,
    state: 'unknown',
    lastCheckedAt: null,
    lastUpAt: null,
    latencyMs: null,
    consecutiveFailures: 0,
    since: null,
    error: null,
  };
}

function unknownProbeStatus(tunnelId: string, probeId: string): TunnelProbeStatus {
  return { ...unknownStatus(tunnelId), probeId };
}
