/*
 * THESIS: Voice quality is an investigative signal path, not a wall of disconnected KPI cards.
 * OWN-WORLD: The incumbent quiet NOC palette, dense tables, semantic status colors, and crisp chart lines.
 * STORY: See fleet quality, isolate the weak cohort, then inspect the exact call and media measurements.
 * FIRST VIEWPORT: Header controls lead into one continuous signal strip, followed by trend and distribution.
 * FORM: Ranked operations workbench; an extension of the established portal surface, so no seed key applies.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  PhoneCall,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import type { VoiceQualityCall, VoiceQualityGrade, VoiceQualityResponse } from '@noc/shared';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/layout/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const ranges = {
  today: { label: 'Today', since: () => { const date = new Date(); date.setHours(0, 0, 0, 0); return date; } },
  '24h': { label: 'Last 24 hours', since: () => new Date(Date.now() - 86400000) },
  '7d': { label: 'Last 7 days', since: () => new Date(Date.now() - 7 * 86400000) },
  '30d': { label: 'Last 30 days', since: () => new Date(Date.now() - 30 * 86400000) },
  all: { label: 'All retained calls', since: () => new Date(0) },
} as const;

type RangeKey = keyof typeof ranges;

export function VoiceQualityPage() {
  const [range, setRange] = useState<RangeKey>('today');
  const [tab, setTab] = useState('overview');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [grade, setGrade] = useState('all');
  const [direction, setDirection] = useState('all');
  const [branchId, setBranchId] = useState('all');
  const [ucmId, setUcmId] = useState('all');
  const [selected, setSelected] = useState<VoiceQualityCall | null>(null);
  const branches = useQuery({ queryKey: ['branches'], queryFn: api.branches });
  const fleet = useQuery({ queryKey: ['ucm'], queryFn: api.ucmFleet });
  const params = useMemo(() => {
    const next = new URLSearchParams({
      since: ranges[range].since().toISOString(),
      until: new Date().toISOString(),
      page: String(page),
      pageSize: '50',
    });
    if (search.trim()) next.set('search', search.trim());
    if (grade !== 'all') next.set('grade', grade);
    if (direction !== 'all') next.set('direction', direction);
    if (branchId !== 'all') next.set('branchId', branchId);
    if (ucmId !== 'all') next.set('ucmId', ucmId);
    return next;
  }, [branchId, direction, grade, page, range, search, ucmId]);
  const quality = useQuery({
    queryKey: ['voice-quality', params.toString()],
    queryFn: () => api.voiceQuality(params),
    refetchInterval: 60_000,
  });
  const branchNames = useMemo(
    () => Object.fromEntries((branches.data?.branches ?? []).map((branch) => [branch.id, branch.name])),
    [branches.data?.branches],
  );
  const ucmNames = useMemo(
    () => Object.fromEntries((fleet.data?.appliances ?? []).map((ucm) => [ucm.id, ucm.name])),
    [fleet.data?.appliances],
  );
  const resetPage = (action: () => void) => { setPage(1); action(); };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Voice Quality"
        description="Measured call quality across every UCM, branch, codec, and completed call."
        actions={
          <>
            <Select value={range} onValueChange={(value) => resetPage(() => setRange(value as RangeKey))}>
              <SelectTrigger className="w-40" aria-label="Time range"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(ranges).map(([value, item]) => <SelectItem key={value} value={value}>{item.label}</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="outline" size="icon" aria-label="Refresh voice quality" disabled={quality.isFetching} onClick={() => void quality.refetch()}>
              <RefreshCw className={cn(quality.isFetching && 'animate-spin')} />
            </Button>
            <Button variant="outline" className="hidden sm:inline-flex" disabled={!quality.data?.total} onClick={() => void exportCsv(params)}>
              <Download /> Export CSV
            </Button>
          </>
        }
      />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line" className="w-full justify-start border-b">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="calls">Call log <span className="text-xs text-muted-foreground">{quality.data?.total ?? 0}</span></TabsTrigger>
        </TabsList>

        <FilterBar
          search={search}
          onSearch={(value) => resetPage(() => setSearch(value))}
          grade={grade}
          onGrade={(value) => resetPage(() => setGrade(value))}
          direction={direction}
          onDirection={(value) => resetPage(() => setDirection(value))}
          branchId={branchId}
          onBranch={(value) => resetPage(() => setBranchId(value))}
          ucmId={ucmId}
          onUcm={(value) => resetPage(() => setUcmId(value))}
          branches={branches.data?.branches ?? []}
          ucms={fleet.data?.appliances ?? []}
        />

        {quality.isLoading ? (
          <div className="flex min-h-80 items-center justify-center"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
        ) : quality.isError ? (
          <EmptyState icon="Activity" title="Voice quality is unavailable" description="The API could not load call-quality history. Check the feature settings and try again." action={<Button variant="outline" onClick={() => void quality.refetch()}>Try again</Button>} />
        ) : (
          <>
            <TabsContent value="overview" className="mt-6"><Overview data={quality.data!} branchNames={branchNames} /></TabsContent>
            <TabsContent value="calls" className="mt-6">
              <CallLog data={quality.data!} page={page} setPage={setPage} branchNames={branchNames} ucmNames={ucmNames} onSelect={setSelected} />
            </TabsContent>
          </>
        )}
      </Tabs>

      <CallDetails call={selected} onOpenChange={(open) => { if (!open) setSelected(null); }} branchNames={branchNames} ucmNames={ucmNames} />
    </div>
  );
}

function FilterBar(props: {
  search: string; onSearch: (value: string) => void;
  grade: string; onGrade: (value: string) => void;
  direction: string; onDirection: (value: string) => void;
  branchId: string; onBranch: (value: string) => void;
  ucmId: string; onUcm: (value: string) => void;
  branches: Array<{ id: string; name: string }>;
  ucms: Array<{ id: string; name: string }>;
}) {
  return (
    <div className="mt-5 flex flex-col gap-3 rounded-lg bg-muted/50 p-3 lg:flex-row lg:items-end">
      <div className="min-w-56 flex-1 space-y-1.5">
        <Label htmlFor="call-search">Find a call</Label>
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input id="call-search" className="bg-background pl-9" value={props.search} onChange={(event) => props.onSearch(event.target.value)} placeholder="Caller, callee, or call ID" /></div>
      </div>
      <FilterSelect label="Quality" value={props.grade} onChange={props.onGrade} options={[['all', 'All quality'], ['poor', 'Poor'], ['fair', 'Fair'], ['good', 'Good'], ['excellent', 'Excellent'], ['unrated', 'Not reported']]} />
      <FilterSelect label="Direction" value={props.direction} onChange={props.onDirection} options={[['all', 'All directions'], ['inbound', 'Inbound'], ['outbound', 'Outbound'], ['internal', 'Internal'], ['unknown', 'Unknown']]} />
      <FilterSelect label="Branch" value={props.branchId} onChange={props.onBranch} options={[['all', 'All branches'], ...props.branches.map((branch) => [branch.id, branch.name] as [string, string]), ['unassigned', 'Unassigned']]} />
      <FilterSelect label="UCM" value={props.ucmId} onChange={props.onUcm} options={[['all', 'All UCMs'], ...props.ucms.map((ucm) => [ucm.id, ucm.name] as [string, string]), ['unassigned', 'Unassigned']]} />
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Array<[string, string]> }) {
  const id = `filter-${label.toLowerCase()}`;
  return <div className="space-y-1.5 lg:w-44"><Label htmlFor={id}>{label}</Label><Select value={value} onValueChange={onChange}><SelectTrigger id={id} className="w-full bg-background"><SelectValue /></SelectTrigger><SelectContent>{options.map(([option, text]) => <SelectItem key={option} value={option}>{text}</SelectItem>)}</SelectContent></Select></div>;
}

function Overview({ data, branchNames }: { data: VoiceQualityResponse; branchNames: Record<string, string> }) {
  const summary = data.summary;
  if (!summary.totalCalls) return <EmptyState icon="PhoneCall" title="No calls in this view" description="Call records appear here after a collector submits completed calls. Change the filters or time range, or verify the quality data source." />;
  return (
    <div className="space-y-5">
      <Card className="overflow-hidden p-0">
        <div className="grid divide-y md:grid-cols-[1.45fr_repeat(3,1fr)] md:divide-x md:divide-y-0">
          <div className="flex items-center gap-5 p-5 sm:p-6">
            <QualityDial value={summary.averageMos} />
            <div><p className="text-sm text-muted-foreground">Average MOS-LQ</p><p className="mt-1 text-3xl font-semibold tracking-tight">{metric(summary.averageMos, 2)}</p><p className="mt-1 text-xs text-muted-foreground">{summary.ratedCalls} of {summary.totalCalls} calls rated</p></div>
          </div>
          <SummaryStat label="Total calls" value={String(summary.totalCalls)} detail="Completed in this view" />
          <SummaryStat label="Poor calls" value={String(summary.poorCalls)} detail={`Below MOS ${data.thresholds.poor.toFixed(1)}`} critical={summary.poorCalls > 0} />
          <SummaryStat label="Unrated calls" value={String(summary.unratedCalls)} detail="Quality not reported by source" />
        </div>
      </Card>
      <div className="grid gap-5 xl:grid-cols-[1.7fr_1fr]">
        <Card className="p-5 sm:p-6"><SectionTitle title="MOS-LQ trend" detail="Hourly average of calls with reported MOS" /><TrendChart points={summary.trend} /></Card>
        <Card className="p-5 sm:p-6"><SectionTitle title="Quality distribution" detail={`${summary.totalCalls} completed calls`} /><QualityDistribution distribution={summary.distribution} /></Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Breakdown title="Codec performance" rows={summary.codecs.slice(0, 8).map((item) => ({ label: item.codec, calls: item.calls, average: item.averageMos }))} />
        <Breakdown title="Branch performance" rows={summary.branches.slice(0, 8).map((item) => ({ label: item.branchId ? (branchNames[item.branchId] ?? 'Unknown branch') : 'Unassigned', calls: item.calls, average: item.averageMos }))} />
      </div>
      <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <WorstCalls calls={summary.worstCalls} />
        <PoorCallSignals calls={summary.worstCalls.filter((call) => call.grade === 'poor')} threshold={data.thresholds.poor} />
      </div>
    </div>
  );
}

function SummaryStat({ label, value, detail, critical = false }: { label: string; value: string; detail: string; critical?: boolean }) {
  return <div className="flex min-h-28 flex-col justify-center p-5 sm:p-6"><p className="text-sm text-muted-foreground">{label}</p><p className={cn('mt-1 text-2xl font-semibold', critical && 'text-status-critical')}>{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div>;
}

function QualityDial({ value }: { value: number | null }) {
  const normalized = value === null ? 0 : Math.max(0, Math.min(1, (value - 1) / 4));
  return <div className="relative size-20 shrink-0"><svg viewBox="0 0 80 80" className="-rotate-90" role="img" aria-label={value === null ? 'No MOS reported' : `Average MOS ${value.toFixed(2)}`}><circle cx="40" cy="40" r="32" fill="none" stroke="currentColor" strokeWidth="7" className="text-muted" /><circle cx="40" cy="40" r="32" fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${normalized * 201} 201`} className={cn(value !== null && value < 3 ? 'text-status-critical' : value !== null && value < 4 ? 'text-status-warn' : 'text-status-ok')} /></svg><PhoneCall className="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-muted-foreground" /></div>;
}

function SectionTitle({ title, detail }: { title: string; detail: string }) {
  return <div className="mb-5"><h2 className="font-semibold">{title}</h2><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div>;
}

function TrendChart({ points }: { points: VoiceQualityResponse['summary']['trend'] }) {
  const rated = points.filter((point) => point.averageMos !== null);
  if (!rated.length) return <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">MOS was not reported for calls in this period.</div>;
  const width = 760; const height = 250; const padX = 42; const padY = 24;
  const firstAt = new Date(rated[0]!.startedAt).getTime();
  const lastAt = new Date(rated.at(-1)!.startedAt).getTime();
  const x = (point: (typeof rated)[number]) => padX + (new Date(point.startedAt).getTime() - firstAt) / Math.max(1, lastAt - firstAt) * (width - padX * 2);
  const y = (value: number) => padY + (5 - value) * ((height - padY * 2) / 4);
  const line = rated.map((point) => `${x(point)},${y(point.averageMos!)}`).join(' ');
  const spanDays = (lastAt - firstAt) / 86400000;
  const every = Math.max(1, Math.ceil(rated.length / 6));
  const label = (point: (typeof rated)[number]) => spanDays >= 2 ? new Date(point.startedAt).toLocaleDateString([], { month: 'short', day: 'numeric' }) : new Date(point.startedAt).toLocaleTimeString([], { hour: '2-digit' });
  return <div className="overflow-x-auto"><svg viewBox={`0 0 ${width} ${height}`} className="h-64 min-w-[620px] w-full" role="img" aria-label="MOS-LQ trend over time"><g className="text-border">{[1,2,3,4,5].map((tick) => <g key={tick}><line x1={padX} x2={width-padX} y1={y(tick)} y2={y(tick)} stroke="currentColor" /><text x={padX-10} y={y(tick)+4} textAnchor="end" fill="currentColor" className="text-[10px]">{tick}</text></g>)}</g><line x1={padX} x2={width-padX} y1={y(3)} y2={y(3)} stroke="var(--status-critical)" strokeDasharray="4 5" opacity=".55" /><polyline points={line} fill="none" stroke="var(--primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />{rated.map((point, index) => <g key={point.startedAt}><circle cx={x(point)} cy={y(point.averageMos!)} r="4" fill="var(--background)" stroke="var(--primary)" strokeWidth="2" />{index % every === 0 || index === rated.length - 1 ? <text x={x(point)} y={height-5} textAnchor="middle" fill="currentColor" className="text-[10px] text-muted-foreground">{label(point)}</text> : null}<title>{`${new Date(point.startedAt).toLocaleString()}: ${point.averageMos!.toFixed(2)} MOS across ${point.ratedCalls} calls`}</title></g>)}</svg></div>;
}

const gradeMeta: Record<VoiceQualityGrade, { label: string; color: string }> = {
  excellent: { label: 'Excellent', color: 'bg-status-ok' }, good: { label: 'Good', color: 'bg-primary' }, fair: { label: 'Fair', color: 'bg-status-warn' }, poor: { label: 'Poor', color: 'bg-status-critical' }, unrated: { label: 'Not reported', color: 'bg-status-unknown' },
};

function QualityDistribution({ distribution }: { distribution: Record<VoiceQualityGrade, number> }) {
  const total = Object.values(distribution).reduce((sum, value) => sum + value, 0);
  return <div className="space-y-4"><div className="flex h-3 overflow-hidden rounded-full bg-muted" aria-label="Quality distribution">{(Object.keys(gradeMeta) as VoiceQualityGrade[]).map((key) => distribution[key] ? <div key={key} className={gradeMeta[key].color} style={{ width: `${distribution[key] / total * 100}%` }} title={`${gradeMeta[key].label}: ${distribution[key]}`} /> : null)}</div><div className="space-y-3">{(Object.keys(gradeMeta) as VoiceQualityGrade[]).map((key) => <div key={key} className="flex items-center justify-between text-sm"><span className="flex items-center gap-2"><span className={cn('size-2 rounded-full', gradeMeta[key].color)} />{gradeMeta[key].label}</span><span><strong>{distribution[key]}</strong> <span className="ml-2 text-xs text-muted-foreground">{total ? Math.round(distribution[key] / total * 100) : 0}%</span></span></div>)}</div></div>;
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ label: string; calls: number; average: number | null }> }) {
  return <Card className="gap-0 overflow-hidden py-0"><div className="border-b px-5 py-4"><h2 className="font-semibold">{title}</h2><p className="mt-1 text-xs text-muted-foreground">Average MOS-LQ with call volume</p></div>{rows.length ? <div className="divide-y">{rows.map((row) => <div key={row.label} className="space-y-2 px-5 py-3"><div className="grid grid-cols-[1fr_auto_auto] items-center gap-5 text-sm"><span className="truncate font-medium">{row.label}</span><span className="text-xs text-muted-foreground">{row.calls} calls</span><QualityValue value={row.average} /></div><div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-label={`${row.label} average MOS ${row.average?.toFixed(2) ?? 'not reported'}`}><div className={cn('h-full rounded-full', row.average === null ? 'bg-status-unknown' : row.average < 3 ? 'bg-status-critical' : row.average < 4 ? 'bg-status-warn' : 'bg-status-ok')} style={{ width: `${row.average === null ? 0 : Math.max(0, (row.average - 1) / 4 * 100)}%` }} /></div></div>)}</div> : <p className="px-5 py-10 text-center text-sm text-muted-foreground">No reported data</p>}</Card>;
}

function WorstCalls({ calls }: { calls: VoiceQualityCall[] }) {
  return <Card className="gap-0 overflow-hidden py-0"><div className="border-b px-5 py-4"><h2 className="font-semibold">Worst calls</h2><p className="mt-1 text-xs text-muted-foreground">Lowest measured MOS-LQ in the current view</p></div>{calls.length ? <div className="divide-y">{calls.map((call) => <div key={call.id} className="grid grid-cols-[1fr_auto] items-center gap-4 px-5 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{call.caller} → {call.callee}</p><p className="mt-0.5 text-xs text-muted-foreground">{new Date(call.startedAt).toLocaleString()} · {call.codec ?? 'Codec not reported'}</p></div><div className="flex items-center gap-3"><QualityValue value={call.mosLq} /><QualityBadge grade={call.grade} /></div></div>)}</div> : <p className="px-5 py-10 text-center text-sm text-muted-foreground">No rated calls in this period</p>}</Card>;
}

function PoorCallSignals({ calls, threshold }: { calls: VoiceQualityCall[]; threshold: number }) {
  return <Card className="gap-0 overflow-hidden py-0"><div className="border-b px-5 py-4"><h2 className="font-semibold">Poor-call signals</h2><p className="mt-1 text-xs text-muted-foreground">Calls below MOS {threshold.toFixed(1)} in the current view</p></div>{calls.length ? <div className="divide-y">{calls.map((call) => <div key={call.id} className="flex items-start gap-3 px-5 py-3"><span className="status-dot status-dot-critical mt-1.5" /><div><p className="text-sm font-medium">Poor quality on {call.caller} → {call.callee}</p><p className="mt-0.5 text-xs text-muted-foreground">MOS {call.mosLq?.toFixed(2)} · jitter {metric(call.jitterMs, 1, ' ms')} · loss {metric(call.packetLossPercent, 2, '%')}</p></div></div>)}</div> : <div className="flex min-h-32 flex-col items-center justify-center px-5 text-center"><span className="status-dot status-dot-ok mb-3" /><p className="text-sm font-medium">No poor calls</p><p className="mt-1 text-xs text-muted-foreground">No calls crossed the poor-quality threshold.</p></div>}</Card>;
}

function CallLog({ data, page, setPage, branchNames, ucmNames, onSelect }: { data: VoiceQualityResponse; page: number; setPage: (page: number) => void; branchNames: Record<string, string>; ucmNames: Record<string, string>; onSelect: (call: VoiceQualityCall) => void }) {
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (!data.calls.length) return <EmptyState icon="PhoneCall" title="No matching calls" description="Change the search, filters, or time range. Calls without quality metrics still appear as Not reported." />;
  return <Card className="gap-0 overflow-hidden py-0"><div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead className="pl-5">Started</TableHead><TableHead>Call</TableHead><TableHead>Branch / UCM</TableHead><TableHead>Duration</TableHead><TableHead>Codec</TableHead><TableHead>MOS-LQ</TableHead><TableHead>Jitter</TableHead><TableHead>Loss</TableHead><TableHead className="pr-5">Quality</TableHead></TableRow></TableHeader><TableBody>{data.calls.map((call) => <TableRow key={call.id}><TableCell className="whitespace-nowrap pl-5"><p className="text-sm">{new Date(call.startedAt).toLocaleDateString()}</p><p className="text-xs text-muted-foreground">{new Date(call.startedAt).toLocaleTimeString()}</p></TableCell><TableCell><button type="button" className="flex items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`View call details for ${call.caller} to ${call.callee}`} onClick={() => onSelect(call)}><DirectionIcon direction={call.direction} /><span><span className="block font-medium">{call.caller} → {call.callee}</span><span className="block text-xs capitalize text-muted-foreground">{call.direction} · {call.disposition}</span></span></button></TableCell><TableCell><p>{call.branchId ? (branchNames[call.branchId] ?? 'Unknown branch') : 'Unassigned'}</p><p className="text-xs text-muted-foreground">{call.ucmId ? (ucmNames[call.ucmId] ?? 'Unknown UCM') : 'No UCM'}</p></TableCell><TableCell className="whitespace-nowrap">{duration(call.durationSeconds)}</TableCell><TableCell>{call.codec ?? '—'}</TableCell><TableCell><QualityValue value={call.mosLq} /></TableCell><TableCell>{metric(call.jitterMs, 1, ' ms')}</TableCell><TableCell>{metric(call.packetLossPercent, 2, '%')}</TableCell><TableCell className="pr-5"><QualityBadge grade={call.grade} /></TableCell></TableRow>)}</TableBody></Table></div><div className="flex items-center justify-between border-t px-5 py-3"><p className="text-xs text-muted-foreground">{(page - 1) * data.pageSize + 1}–{Math.min(page * data.pageSize, data.total)} of {data.total}</p><div className="flex items-center gap-2"><Button variant="outline" size="icon" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft /></Button><span className="text-xs">Page {page} of {pages}</span><Button variant="outline" size="icon" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight /></Button></div></div></Card>;
}

function DirectionIcon({ direction }: { direction: VoiceQualityCall['direction'] }) {
  const Icon = direction === 'inbound' ? ArrowDownLeft : direction === 'outbound' ? ArrowUpRight : ArrowLeftRight;
  return <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"><Icon className="size-4 text-muted-foreground" /></span>;
}

function QualityValue({ value }: { value: number | null }) {
  return value === null ? <span className="text-muted-foreground">—</span> : <span className={cn('font-semibold', value < 3 ? 'text-status-critical' : value < 4 ? 'text-status-warn' : 'text-status-ok')}>{value.toFixed(2)}</span>;
}

function QualityBadge({ grade }: { grade: VoiceQualityGrade }) {
  return <Badge variant="outline" className={cn('whitespace-nowrap', grade === 'poor' && 'border-status-critical/40 text-status-critical', grade === 'fair' && 'border-status-warn/40 text-status-warn', grade === 'excellent' && 'border-status-ok/40 text-status-ok')}>{gradeMeta[grade].label}</Badge>;
}

function CallDetails({ call, onOpenChange, branchNames, ucmNames }: { call: VoiceQualityCall | null; onOpenChange: (open: boolean) => void; branchNames: Record<string, string>; ucmNames: Record<string, string> }) {
  return <Sheet open={Boolean(call)} onOpenChange={onOpenChange}><SheetContent className="overflow-y-auto sm:max-w-lg">{call ? <><SheetHeader className="border-b"><SheetTitle>{call.caller} → {call.callee}</SheetTitle><SheetDescription>{new Date(call.startedAt).toLocaleString()} · {duration(call.durationSeconds)}</SheetDescription></SheetHeader><div className="space-y-6 px-4 pb-6"><div className="flex items-center justify-between"><QualityBadge grade={call.grade} /><span className="text-3xl font-semibold">{call.mosLq?.toFixed(2) ?? '—'} <span className="text-sm font-normal text-muted-foreground">MOS-LQ</span></span></div><DetailGroup title="Media measurements" items={[['Jitter', metric(call.jitterMs, 1, ' ms')], ['Packet loss', metric(call.packetLossPercent, 2, '%')], ['Latency', metric(call.latencyMs, 1, ' ms')], ['Codec', call.codec ?? 'Not reported']]} /><DetailGroup title="Call context" items={[['Direction', capitalize(call.direction)], ['Disposition', capitalize(call.disposition)], ['Branch', call.branchId ? (branchNames[call.branchId] ?? 'Unknown branch') : 'Unassigned'], ['UCM', call.ucmId ? (ucmNames[call.ucmId] ?? 'Unknown UCM') : 'Unassigned']]} /><DetailGroup title="Record" items={[['Source', call.source], ['External ID', call.externalId ?? 'Not reported'], ['Received', new Date(call.receivedAt).toLocaleString()], ['Record ID', call.id]]} /></div></> : null}</SheetContent></Sheet>;
}

function DetailGroup({ title, items }: { title: string; items: Array<[string, string]> }) {
  return <section><h3 className="mb-2 text-sm font-semibold">{title}</h3><dl className="divide-y rounded-lg border">{items.map(([label, value]) => <div key={label} className="grid grid-cols-[7rem_1fr] gap-4 px-3 py-2.5 text-sm"><dt className="text-muted-foreground">{label}</dt><dd className="break-all text-right font-medium">{value}</dd></div>)}</dl></section>;
}

function metric(value: number | null, digits: number, suffix = '') { return value === null ? '—' : `${value.toFixed(digits)}${suffix}`; }
function duration(seconds: number) { const minutes = Math.floor(seconds / 60); return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`; }
function capitalize(value: string) { return value.charAt(0).toUpperCase() + value.slice(1); }

async function exportCsv(params: URLSearchParams) {
  const exportParams = new URLSearchParams(params);
  exportParams.delete('page'); exportParams.delete('pageSize');
  const url = URL.createObjectURL(await api.voiceQualityExport(exportParams));
  const link = document.createElement('a'); link.href = url; link.download = `voice-quality-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(url);
}
