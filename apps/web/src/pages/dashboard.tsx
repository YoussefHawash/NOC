import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock3, Database, Play, RefreshCw, Save, ServerCog } from 'lucide-react';
import { toast } from 'sonner';
import { hasRole, type ManagedService, type ManagedServiceStatus } from '@noc/shared';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/empty-state';
import { StatusDot, type StatusLevel } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, ApiRequestError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

const STATUS: Record<ManagedServiceStatus, { label: string; level: StatusLevel }> = {
  idle: { label: 'Waiting', level: 'unknown' },
  running: { label: 'Running', level: 'maintenance' },
  succeeded: { label: 'Healthy', level: 'ok' },
  failed: { label: 'Failed', level: 'critical' },
  disabled: { label: 'Disabled', level: 'unknown' },
  stale: { label: 'Runner offline', level: 'warn' },
};

function formatTimestamp(value: string | null): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(value));
}

function formatInterval(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  return error instanceof Error ? error.message : 'The request failed';
}

function Status({ service }: { service: ManagedService }) {
  const state = STATUS[service.status];
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <StatusDot level={state.level} />
      <span>{state.label}</span>
    </span>
  );
}

function ResultPreview({ result }: { result: Record<string, unknown> | null }) {
  if (!result) return <span className="text-muted-foreground">No result yet</span>;
  const entries = Object.entries(result);
  const first = entries[0];
  if (!first) return <span className="text-muted-foreground">Empty result</span>;
  const value = typeof first[1] === 'object' ? JSON.stringify(first[1]) : String(first[1]);
  return (
    <span className="block max-w-56 truncate" title={`${first[0]}: ${value}`}>
      <span className="text-muted-foreground">{first[0]}:</span> {value}
    </span>
  );
}

function ServiceRow({
  service,
  selected,
  canOperate,
  canAdmin,
  onSelect,
}: {
  service: ManagedService;
  selected: boolean;
  canOperate: boolean;
  canAdmin: boolean;
  onSelect: () => void;
}) {
  const queryClient = useQueryClient();
  const [cycle, setCycle] = useState(String(service.intervalSeconds));

  useEffect(() => setCycle(String(service.intervalSeconds)), [service.intervalSeconds]);

  const update = useMutation({
    mutationFn: (patch: {
      enabled?: boolean;
      executionMode?: 'scheduled' | 'on_demand';
      intervalSeconds?: number;
    }) =>
      api.updateService(service.id, patch),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['services'] });
      toast.success(`${service.name} updated`);
    },
    onError: (error) => toast.error(`Could not update ${service.name}: ${errorMessage(error)}`),
  });

  const run = useMutation({
    mutationFn: () => api.runService(service.id),
    onSuccess: async () => {
      toast.success(`${service.name} queued to run now`);
      await queryClient.invalidateQueries({ queryKey: ['services'] });
    },
    onError: (error) => toast.error(`Could not run ${service.name}: ${errorMessage(error)}`),
  });

  const parsedCycle = Number(cycle);
  const validCycle = Number.isInteger(parsedCycle) && parsedCycle >= 5 && parsedCycle <= 86_400;
  const cycleDirty = validCycle && parsedCycle !== service.intervalSeconds;

  return (
    <TableRow
      data-state={selected ? 'selected' : undefined}
      className="cursor-pointer align-top"
      onClick={onSelect}
    >
      <TableCell className="min-w-64 py-3">
        <div className="flex items-start gap-3">
          <StatusDot level={STATUS[service.status].level} className="mt-1.5" />
          <div className="min-w-0">
            <div className="font-medium text-foreground">{service.name}</div>
            <div className="mt-0.5 max-w-sm whitespace-normal text-xs leading-5 text-muted-foreground">
              {service.description}
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell className="py-3"><Status service={service} /></TableCell>
      <TableCell className="py-3 text-muted-foreground">{formatTimestamp(service.lastFinishedAt)}</TableCell>
      <TableCell className="min-w-72 py-3" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center gap-3">
          <Select
            value={service.executionMode}
            disabled={!canAdmin || update.isPending}
            onValueChange={(executionMode: 'scheduled' | 'on_demand') =>
              update.mutate({ executionMode })
            }
          >
            <SelectTrigger size="sm" className="w-32" aria-label={`${service.name} execution mode`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="scheduled">Scheduled</SelectItem>
              <SelectItem value="on_demand">On demand</SelectItem>
            </SelectContent>
          </Select>
          {service.executionMode === 'scheduled' ? (
            <div className="flex items-center gap-2">
              <Label htmlFor={`cycle-${service.id}`} className="sr-only">
                {service.name} cycle time in seconds
              </Label>
              <Input
                id={`cycle-${service.id}`}
                type="number"
                inputMode="numeric"
                min={5}
                max={86_400}
                value={cycle}
                disabled={!canAdmin || update.isPending}
                aria-invalid={!validCycle}
                onChange={(event) => setCycle(event.target.value)}
                className="w-24"
              />
              <span className="text-xs text-muted-foreground">sec</span>
              {cycleDirty ? (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Save ${service.name} cycle time`}
                  disabled={update.isPending}
                  onClick={() => update.mutate({ intervalSeconds: parsedCycle })}
                >
                  <Save className="size-4" />
                </Button>
              ) : null}
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">API call only</span>
          )}
        </div>
      </TableCell>
      <TableCell className="min-w-44 py-3"><ResultPreview result={service.lastResult} /></TableCell>
      <TableCell className="py-3 text-right" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-end gap-3">
          <div className="flex items-center gap-2">
            <Switch
              id={`enabled-${service.id}`}
              checked={service.enabled}
              disabled={!canAdmin || update.isPending}
              onCheckedChange={(enabled) => update.mutate({ enabled })}
            />
            <Label htmlFor={`enabled-${service.id}`} className="text-xs text-muted-foreground">
              {service.enabled ? 'On' : 'Off'}
            </Label>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!canOperate || !service.enabled || run.isPending || service.status === 'running'}
            onClick={() => run.mutate()}
          >
            <Play className={cn('size-3.5', run.isPending && 'animate-pulse')} />
            Run now
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function ServiceDetail({ service }: { service: ManagedService }) {
  const runs = useQuery({
    queryKey: ['service-runs', service.id],
    queryFn: () => api.serviceRuns(service.id, 8),
    refetchInterval: service.status === 'running' ? 2_000 : 15_000,
  });

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(24rem,0.8fr)]">
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle className="text-base">Latest stored result</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              Written by <span className="font-mono text-xs text-foreground">{service.script}</span>
            </p>
          </div>
          <Badge variant="outline">
            {service.executionMode === 'scheduled'
              ? `every ${formatInterval(service.intervalSeconds)}`
              : 'on demand'}
          </Badge>
        </CardHeader>
        <CardContent>
          {service.lastResult ? (
            <pre className="max-h-72 overflow-auto rounded-lg bg-muted p-4 text-xs leading-6 text-foreground">
              {JSON.stringify(service.lastResult, null, 2)}
            </pre>
          ) : (
            <EmptyState
              icon="Database"
              title="No stored result"
              description="The runner has not completed this service yet. Run it now or wait for its next cycle."
              className="py-8"
            />
          )}
          {service.lastError ? (
            <div className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              {service.lastError}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent runs</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {runs.isLoading ? (
            <div className="space-y-3 px-6"><Skeleton className="h-8" /><Skeleton className="h-8" /></div>
          ) : runs.data?.runs.length ? (
            <div className="divide-y">
              {runs.data.runs.map((run) => (
                <div key={run.id} className="flex items-center gap-3 px-6 py-3 text-sm">
                  <StatusDot level={run.status === 'failed' ? 'critical' : run.status === 'running' ? 'maintenance' : 'ok'} />
                  <span className="min-w-0 flex-1 capitalize">{run.status}</span>
                  <Badge variant="secondary" className="font-normal">{run.trigger}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {run.durationMs === null ? 'in progress' : `${run.durationMs} ms`}
                  </span>
                  <span className="hidden text-xs text-muted-foreground sm:inline">
                    {formatTimestamp(run.startedAt)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="px-6 pb-4 text-sm text-muted-foreground">No runs recorded yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: api.services,
    refetchInterval: 5_000,
  });
  const services = servicesQuery.data?.services ?? [];
  const selected = services.find((service) => service.id === selectedId) ?? services[0] ?? null;
  const canOperate = user ? hasRole(user.role, 'operator') : false;
  const canAdmin = user ? hasRole(user.role, 'admin') : false;
  const running = services.filter((service) => service.status === 'running').length;
  const failed = services.filter((service) => service.status === 'failed').length;
  const offline = services.some((service) => service.status === 'stale');
  const nextRun = useMemo(
    () => services.map((service) => service.nextRunAt).filter((value): value is string => Boolean(value)).sort()[0] ?? null,
    [services],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Services"
        description="Choose whether each standalone collector runs on a schedule or only when called through the API."
        actions={
          <Button
            variant="outline"
            disabled={servicesQuery.isFetching}
            onClick={() => void queryClient.invalidateQueries({ queryKey: ['services'] })}
          >
            <RefreshCw className={cn('size-4', servicesQuery.isFetching && 'animate-spin')} />
            Refresh status
          </Button>
        }
      />

      <div className="grid overflow-hidden rounded-xl border bg-card sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex items-center gap-3 border-b p-4 sm:border-r xl:border-b-0">
          <ServerCog className="size-5 text-muted-foreground" />
          <div>
            <p className="text-xs text-muted-foreground">Runner</p>
            <p className="mt-0.5 flex items-center gap-2 text-sm font-medium">
              <StatusDot level={offline ? 'warn' : services.length ? 'ok' : 'unknown'} />
              {offline ? 'Heartbeat lost' : services.length ? 'Connected' : 'Not started'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 border-b p-4 xl:border-r xl:border-b-0">
          <Database className="size-5 text-muted-foreground" />
          <div><p className="text-xs text-muted-foreground">Registered</p><p className="mt-0.5 text-sm font-medium">{services.length} services</p></div>
        </div>
        <div className="flex items-center gap-3 border-b p-4 sm:border-r sm:border-b-0">
          {failed ? <RefreshCw className="size-5 text-status-critical" /> : <Check className="size-5 text-status-ok" />}
          <div><p className="text-xs text-muted-foreground">Workload</p><p className="mt-0.5 text-sm font-medium">{running} running · {failed} failed</p></div>
        </div>
        <div className="flex items-center gap-3 p-4">
          <Clock3 className="size-5 text-muted-foreground" />
          <div><p className="text-xs text-muted-foreground">Next cycle</p><p className="mt-0.5 text-sm font-medium">{nextRun ? formatTimestamp(nextRun) : 'On demand only'}</p></div>
        </div>
      </div>

      {servicesQuery.isLoading ? (
        <div className="space-y-3"><Skeleton className="h-12" /><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
      ) : servicesQuery.isError ? (
        <EmptyState
          icon="Database"
          title="Service control is unavailable"
          description={`${errorMessage(servicesQuery.error)}. Check the API and database, then retry.`}
          action={<Button onClick={() => void servicesQuery.refetch()}>Retry</Button>}
        />
      ) : services.length === 0 ? (
        <EmptyState
          icon="Database"
          title="Start the service runner"
          description="No collectors are registered yet. Start `python -m services` from the repository root; they will appear here automatically."
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="pl-4">Service</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last completed</TableHead>
                  <TableHead>Execution</TableHead>
                  <TableHead>Stored result</TableHead>
                  <TableHead className="pr-4 text-right">Controls</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {services.map((service) => (
                  <ServiceRow
                    key={service.id}
                    service={service}
                    selected={selected?.id === service.id}
                    canOperate={canOperate}
                    canAdmin={canAdmin}
                    onSelect={() => setSelectedId(service.id)}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
          {selected ? <ServiceDetail service={selected} /> : null}
        </>
      )}
    </div>
  );
}
