import type {
  TunnelHistoryBucket,
  TunnelHistoryState,
  TunnelWatchdog,
  TunnelWatchdogStatus,
} from '@noc/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { aggregate, formatDuration, formatPercent, sevenDays, slots, totals } from './history';

const SLOT_COLOR = {
  up: 'bg-status-ok',
  degraded: 'bg-status-warn',
  down: 'bg-status-critical',
  unknown: 'bg-muted',
} as const;

const STATE_TEXT: Record<TunnelHistoryState, string> = {
  up: 'Up',
  degraded: 'Degraded',
  down: 'Down',
  unknown: 'No samples',
};

interface HistoryViewProps {
  tunnels: TunnelWatchdog[];
  statuses: Record<string, TunnelWatchdogStatus>;
  history: Record<string, TunnelHistoryBucket[]>;
  pollIntervalSeconds: number;
  branchNames: Record<string, string>;
}

export function HistoryView({ tunnels, statuses, history, pollIntervalSeconds, branchNames }: HistoryViewProps) {
  const allBuckets = tunnels.flatMap((tunnel) => history[tunnel.id] ?? []);
  const all = totals(allBuckets);
  const clean = tunnels.filter((tunnel) => {
    const value = totals(history[tunnel.id] ?? []);
    return value.knownChecks > 0 && value.downChecks === 0 && value.degradedChecks === 0;
  }).length;
  const impactedHours = tunnels.reduce((count, tunnel) => {
    const buckets = history[tunnel.id] ?? [];
    return count + sevenDays().reduce((days, day) => days + slots(buckets, day.start, day.end, 24).filter((slot) => slot.state === 'down' || slot.state === 'degraded').length, 0);
  }, 0);
  const totalDowntimeSeconds = all.downChecks * pollIntervalSeconds;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Summary label="Average uptime" value={formatPercent(all.availabilityPercent)} tone={all.availabilityPercent === null ? 'neutral' : all.availabilityPercent < 99 ? 'critical' : 'ok'} />
        <Summary label="Clean all week" value={all.knownChecks ? `${clean}/${tunnels.length}` : '—'} tone={all.knownChecks ? 'ok' : 'neutral'} />
        <Summary label="Impacted hours" value={all.knownChecks ? String(impactedHours) : '—'} tone={all.knownChecks ? 'warn' : 'neutral'} />
        <Summary label="Total downtime" value={all.knownChecks ? formatDuration(totalDowntimeSeconds) : '—'} tone={all.knownChecks ? 'critical' : 'neutral'} />
      </div>

      {tunnels.map((tunnel) => {
        const buckets = history[tunnel.id] ?? [];
        const summary = totals(buckets);
        const days = sevenDays();
        const daySummaries = days.map((day) => ({ ...day, value: aggregate(buckets, day.start, day.end) }));
        const sampledDays = daySummaries.filter((day) => day.value.availabilityPercent !== null);
        const worst = sampledDays.reduce<(typeof sampledDays)[number] | null>(
          (current, day) => !current || (day.value.availabilityPercent ?? 101) < (current.value.availabilityPercent ?? 101) ? day : current,
          null,
        );
        const status = statuses[tunnel.id]?.state ?? 'unknown';
        const downSeconds = summary.downChecks * pollIntervalSeconds;
        const degradedSeconds = summary.degradedChecks * pollIntervalSeconds;

        return (
          <Card key={tunnel.id} className="gap-4 py-4">
            <CardHeader className="gap-3 px-4 md:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className={cn('rounded-md', status === 'up' ? 'bg-status-ok text-white' : status === 'down' ? 'bg-status-critical text-white' : status === 'degraded' ? 'bg-status-warn text-foreground' : 'bg-status-unknown text-white')}>
                  {status === 'up' ? 'Up' : status === 'down' ? 'Down' : status === 'degraded' ? 'Degraded' : status === 'paused' ? 'Paused' : 'Waiting'}
                </Badge>
                <h2 className="font-semibold">{tunnel.name}</h2>
                <span className="font-mono text-sm text-muted-foreground">{tunnel.firewallIp}</span>
                {tunnel.branchId && branchNames[tunnel.branchId] ? <span className="text-xs text-muted-foreground">· {branchNames[tunnel.branchId]}</span> : null}
                <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span><strong className="font-semibold text-status-ok">{formatPercent(summary.availabilityPercent)}</strong> <span className="text-muted-foreground">uptime</span></span>
                  <span className="text-status-critical">{formatDuration(downSeconds)} down</span>
                  <span className="text-status-warn">{formatDuration(degradedSeconds)} degraded</span>
                  <span className="text-muted-foreground">worst {worst ? `${worst.start.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} (${formatPercent(worst.value.availabilityPercent)})` : '—'}</span>
                </div>
              </div>
            </CardHeader>

            <CardContent className="overflow-x-auto px-4 pb-1 md:px-5">
              <div className="min-w-[760px]">
                <div className="mb-2 grid grid-cols-[6.5rem_repeat(4,1fr)_3.5rem] text-[11px] text-muted-foreground">
                  <span />
                  <span>00</span><span>06</span><span>12</span><span>18</span><span />
                </div>
                <div className="space-y-1.5">
                  {daySummaries.map((day, dayIndex) => {
                    const hours = slots(buckets, day.start, day.end, 24);
                    return (
                      <div key={day.start.toISOString()} className="grid grid-cols-[6.5rem_minmax(0,1fr)_3.5rem] items-center gap-2">
                        <span className={cn('text-xs text-muted-foreground', dayIndex === 6 && 'font-semibold text-foreground')}>
                          {day.start.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}
                        </span>
                        <div className="grid h-5 grid-cols-24 gap-0.5">
                          {hours.map((hour) => (
                            <span key={hour.start.toISOString()} className={cn('rounded-[2px]', SLOT_COLOR[hour.state])} title={`${hour.start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${STATE_TEXT[hour.state]}`} />
                          ))}
                        </div>
                        <span className={cn('text-right text-xs', day.value.state === 'down' ? 'text-status-critical' : day.value.state === 'degraded' ? 'text-status-warn' : day.value.state === 'up' ? 'text-status-ok' : 'text-muted-foreground')}>
                          {formatPercent(day.value.availabilityPercent)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </CardContent>
            <div className="border-t px-4 pt-3 text-sm text-muted-foreground md:px-5">
              {tunnel.probes.length > 0
                ? `Carries ${tunnel.probes.length} ${tunnel.probes.length === 1 ? 'probe' : 'probes'}: ${tunnel.probes.map((probe) => probe.name).join(' · ')}`
                : 'Gateway-only coverage — no downstream probes configured'}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function Summary({ label, value, tone }: { label: string; value: string; tone: 'ok' | 'warn' | 'critical' | 'neutral' }) {
  const toneClass = tone === 'ok' ? 'text-status-ok' : tone === 'warn' ? 'text-status-warn' : tone === 'critical' ? 'text-status-critical' : 'text-muted-foreground';
  return (
    <Card className="gap-1 py-4">
      <CardContent className="px-5">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className={cn('mt-1 text-2xl font-semibold tracking-tight', toneClass)}>{value}</p>
      </CardContent>
    </Card>
  );
}
