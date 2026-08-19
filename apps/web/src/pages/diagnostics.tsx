import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  CheckCircle2,
  CircleHelp,
  CircleX,
  Clock3,
  Loader2,
  Network,
  PlugZap,
  Radio,
  TriangleAlert,
} from 'lucide-react';
import type { PingResult, PortCheckResult } from '@noc/shared';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/empty-state';
import { StatusLabel } from '@/components/status';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { useFeatures } from '@/lib/features';

/**
 * THESIS: Diagnostics is a single focused workbench, not a dashboard of tool cards.
 * OWN-WORLD: It inherits the portal's restrained surfaces, compact controls, semantic status, and tabular data.
 * STORY: Choose a check, name a target, run it, and read an unambiguous result without leaving the page.
 * FIRST VIEWPORT: Page header above one bordered console; tabs select the tool, with inputs left and results right.
 * FORM: Split-console workbench, the direct structure for two specified one-off tasks; no concept seed required.
 */

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formatMilliseconds(value: number | null): string {
  if (value === null) return '—';
  if (value > 0 && value < 1) return '<1 ms';
  return `${Math.round(value * 10) / 10} ms`;
}

function ResultField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1 border-t pt-4 first:border-t-0 first:pt-0 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-5 sm:first:border-l-0 sm:first:pl-0 sm:[&:nth-child(3n+1)]:border-l-0 sm:[&:nth-child(3n+1)]:pl-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-all text-sm font-medium">{children}</dd>
    </div>
  );
}

function ResultShell({
  title,
  level,
  message,
  children,
}: {
  title: string;
  level: 'ok' | 'warn' | 'critical' | 'unknown';
  message: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-80 flex-col" aria-live="polite">
      <div className="flex flex-col gap-4 border-b p-6 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            {level === 'ok' ? (
              <CheckCircle2 className="size-5 text-status-ok" aria-hidden="true" />
            ) : level === 'warn' ? (
              <TriangleAlert className="size-5 text-status-warn" aria-hidden="true" />
            ) : level === 'unknown' ? (
              <CircleHelp className="size-5 text-status-unknown" aria-hidden="true" />
            ) : (
              <CircleX className="size-5 text-status-critical" aria-hidden="true" />
            )}
            <h2 className="text-base font-semibold">{title}</h2>
          </div>
          <p className="text-sm text-muted-foreground">{message}</p>
        </div>
        <StatusLabel
          level={level}
          text={
            level === 'ok'
              ? 'Successful'
              : level === 'warn'
                ? 'Degraded'
                : level === 'unknown'
                  ? 'Unknown'
                  : 'Failed'
          }
        />
      </div>
      <dl className="grid flex-1 content-start gap-4 p-6 sm:grid-cols-3">{children}</dl>
    </div>
  );
}

function PingDetails({ result }: { result: PingResult }) {
  const titles: Record<PingResult['status'], string> = {
    reachable: 'Host is reachable',
    degraded: 'Host replied with packet loss',
    unreachable: 'Host did not reply',
    unresolved: 'Host could not be resolved',
  };
  const levels: Record<PingResult['status'], 'ok' | 'warn' | 'critical' | 'unknown'> = {
    reachable: 'ok',
    degraded: 'warn',
    unreachable: 'critical',
    unresolved: 'unknown',
  };
  return (
    <ResultShell
      title={titles[result.status]}
      level={levels[result.status]}
      message={result.message}
    >
      <ResultField label="Target">
        <span className="font-mono">{result.host}</span>
      </ResultField>
      <ResultField label="Resolved address">
        <span className="font-mono">{result.address ?? '—'}</span>
      </ResultField>
      <ResultField label="Replies">
        {result.received} / {result.transmitted}
      </ResultField>
      <ResultField label="Packet loss">{result.packetLossPercent}%</ResultField>
      <ResultField label="Average latency">
        {formatMilliseconds(result.latencyMs?.average ?? null)}
      </ResultField>
      <ResultField label="Latency range">
        {result.latencyMs
          ? `${formatMilliseconds(result.latencyMs.min)} – ${formatMilliseconds(result.latencyMs.max)}`
          : '—'}
      </ResultField>
    </ResultShell>
  );
}

function PortDetails({ result }: { result: PortCheckResult }) {
  const titles: Record<PortCheckResult['status'], string> = {
    open: 'Port is open',
    refused: 'Connection was refused',
    timeout: 'Connection timed out',
    unresolved: 'Host could not be resolved',
    unreachable: 'Network path is unavailable',
    error: 'Port check failed',
  };
  const tcpStates: Record<PortCheckResult['status'], string> = {
    open: 'Open',
    refused: 'Closed (refused)',
    timeout: 'No response',
    unresolved: 'Not checked',
    unreachable: 'Not checked',
    error: 'Unknown',
  };
  const level = result.open
    ? 'ok'
    : result.status === 'unresolved' || result.status === 'error'
      ? 'unknown'
      : 'critical';
  return (
    <ResultShell
      title={titles[result.status]}
      level={level}
      message={result.message}
    >
      <ResultField label="Target">
        <span className="font-mono">
          {result.host}:{result.port}
        </span>
      </ResultField>
      <ResultField label="Resolved address">
        <span className="font-mono">{result.address ?? '—'}</span>
      </ResultField>
      <ResultField label="TCP state">{tcpStates[result.status]}</ResultField>
      <ResultField label="Connect time">{formatMilliseconds(result.latencyMs)}</ResultField>
      <ResultField label="Check duration">{formatMilliseconds(result.durationMs)}</ResultField>
    </ResultShell>
  );
}

function PendingResult({ type }: { type: 'ping' | 'port' }) {
  return (
    <div className="flex min-h-80 items-center justify-center p-6" role="status" aria-live="polite">
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
        {type === 'ping' ? 'Sending four ping attempts…' : 'Opening a TCP connection…'}
      </div>
    </div>
  );
}

function ResultError({ message }: { message: string }) {
  return (
    <div className="flex min-h-80 items-start p-6" aria-live="polite">
      <Alert variant="destructive">
        <CircleX />
        <AlertTitle>Diagnostic could not run</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
    </div>
  );
}

export function DiagnosticsPage() {
  const [pingHost, setPingHost] = useState('');
  const [pingValidation, setPingValidation] = useState<string | null>(null);
  const [portHost, setPortHost] = useState('');
  const [port, setPort] = useState('');
  const [portValidation, setPortValidation] = useState<string | null>(null);
  const { data: features } = useFeatures();

  const ping = useMutation({ mutationFn: (host: string) => api.pingHost(host) });
  const portCheck = useMutation({
    mutationFn: ({ host, targetPort }: { host: string; targetPort: number }) =>
      api.checkPort(host, targetPort),
  });

  function submitPing(event: FormEvent) {
    event.preventDefault();
    const host = pingHost.trim();
    if (!host) {
      setPingValidation('Enter a hostname or IP address.');
      return;
    }
    setPingValidation(null);
    ping.mutate(host);
  }

  function submitPort(event: FormEvent) {
    event.preventDefault();
    const host = portHost.trim();
    const targetPort = Number(port);
    if (!host) {
      setPortValidation('Enter a hostname or IP address.');
      return;
    }
    if (!/^\d+$/.test(port) || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65_535) {
      setPortValidation('Enter a TCP port from 1 to 65535.');
      return;
    }
    setPortValidation(null);
    portCheck.mutate({ host, targetPort });
  }

  const diagnosticsEnabled = features?.state['diagnostics']?.enabled ?? true;
  if (!diagnosticsEnabled) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Diagnostics"
          description="Run one-off network checks from the API server's network path."
        />
        <EmptyState
          icon="Wrench"
          title="Diagnostics is disabled"
          description="An administrator can enable this feature in Settings before operators run network checks."
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/settings#diagnostics">View Diagnostics settings</Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Diagnostics"
        description="Run one-off checks from the API server's network path. Results stay on this page and are not saved."
      />

      <Card className="gap-0 overflow-hidden py-0">
        <Tabs defaultValue="ping" className="gap-0">
          <div className="border-b px-5 pt-3">
            <TabsList variant="line" aria-label="Diagnostic type">
              <TabsTrigger value="ping">
                <Radio />
                Ping host
              </TabsTrigger>
              <TabsTrigger value="port">
                <PlugZap />
                Check port
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="ping" className="m-0">
            <div className="grid lg:grid-cols-[22rem_minmax(0,1fr)]">
              <form className="space-y-6 border-b bg-muted/20 p-6 lg:border-r lg:border-b-0" onSubmit={submitPing}>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Activity className="size-4 text-muted-foreground" aria-hidden="true" />
                    <h2 className="font-semibold">ICMP reachability</h2>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Sends four echo requests from the API server.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ping-host">Hostname or IP address</Label>
                  <Input
                    id="ping-host"
                    value={pingHost}
                    placeholder="router.example.net"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={Boolean(pingValidation)}
                    aria-describedby="ping-host-help ping-host-error"
                    onChange={(event) => {
                      setPingHost(event.target.value);
                      setPingValidation(null);
                      ping.reset();
                    }}
                  />
                  <p id="ping-host-help" className="text-xs text-muted-foreground">
                    Use a DNS name, IPv4 address, or IPv6 address.
                  </p>
                  {pingValidation ? (
                    <p id="ping-host-error" className="text-xs text-destructive">
                      {pingValidation}
                    </p>
                  ) : null}
                </div>
                <Button type="submit" className="w-full" disabled={ping.isPending}>
                  {ping.isPending ? <Loader2 className="animate-spin" /> : <Radio />}
                  {ping.isPending ? 'Pinging…' : 'Run ping'}
                </Button>
              </form>

              {ping.isPending ? (
                <PendingResult type="ping" />
              ) : ping.isError ? (
                <ResultError message={errorMessage(ping.error, 'The ping request failed.')} />
              ) : ping.data ? (
                <PingDetails result={ping.data} />
              ) : (
                <EmptyState
                  icon="Activity"
                  title="Ready to test reachability"
                  description="Enter a host and run the check. Reply count, packet loss, and latency will appear here."
                  className="min-h-80 rounded-none border-0 py-10"
                />
              )}
            </div>
          </TabsContent>

          <TabsContent value="port" className="m-0">
            <div className="grid lg:grid-cols-[22rem_minmax(0,1fr)]">
              <form className="space-y-6 border-b bg-muted/20 p-6 lg:border-r lg:border-b-0" onSubmit={submitPort}>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Network className="size-4 text-muted-foreground" aria-hidden="true" />
                    <h2 className="font-semibold">TCP connection</h2>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Attempts one connection with a five-second timeout.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="port-host">Hostname or IP address</Label>
                  <Input
                    id="port-host"
                    value={portHost}
                    placeholder="switch.example.net"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={Boolean(portValidation && !portHost.trim())}
                    aria-describedby="port-host-help port-check-error"
                    onChange={(event) => {
                      setPortHost(event.target.value);
                      setPortValidation(null);
                      portCheck.reset();
                    }}
                  />
                  <p id="port-host-help" className="text-xs text-muted-foreground">
                    The connection originates from the API server.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="target-port">TCP port</Label>
                  <Input
                    id="target-port"
                    value={port}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={65_535}
                    placeholder="443"
                    aria-invalid={Boolean(portValidation && portHost.trim())}
                    aria-describedby="port-check-error"
                    onChange={(event) => {
                      setPort(event.target.value);
                      setPortValidation(null);
                      portCheck.reset();
                    }}
                  />
                  {portValidation ? (
                    <p id="port-check-error" className="text-xs text-destructive">
                      {portValidation}
                    </p>
                  ) : null}
                </div>
                <Button type="submit" className="w-full" disabled={portCheck.isPending}>
                  {portCheck.isPending ? <Loader2 className="animate-spin" /> : <PlugZap />}
                  {portCheck.isPending ? 'Checking…' : 'Check port'}
                </Button>
              </form>

              {portCheck.isPending ? (
                <PendingResult type="port" />
              ) : portCheck.isError ? (
                <ResultError message={errorMessage(portCheck.error, 'The port check failed.')} />
              ) : portCheck.data ? (
                <PortDetails result={portCheck.data} />
              ) : (
                <EmptyState
                  icon="Globe"
                  title="Ready to check a TCP port"
                  description="Enter a host and port to see whether the API server can establish a connection."
                  className="min-h-80 rounded-none border-0 py-10"
                />
              )}
            </div>
          </TabsContent>
        </Tabs>
      </Card>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Clock3 className="size-3.5" aria-hidden="true" />
        Diagnostic results are temporary and disappear when this page is reloaded.
      </p>
    </div>
  );
}
