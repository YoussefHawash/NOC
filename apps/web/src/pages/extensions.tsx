/**
 * THESIS: Extensions are a searchable cross-branch register, not a detail hidden inside a PBX card.
 * OWN-WORLD: The portal's quiet table surfaces, semantic status pips, explicit labels, and compact controls.
 * STORY: Pick a branch, find a person or number, then verify its endpoint, IP, and current UCM state.
 * FIRST VIEWPORT: Header and refresh lead directly into branch and search controls above the register.
 * FORM: Filtered operations register, separated from the UCM fleet at the user's direction.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, RefreshCw, Search, Server } from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  UcmAppliance,
  UcmExtension,
  UcmExtensionState,
  UcmExtensionsResponse,
  UcmExtensionsSnapshot,
} from '@noc/shared';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/layout/page-header';
import { StatusLabel, type StatusLevel } from '@/components/status';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useLiveCollectorRefetchInterval } from '@/hooks/use-collector-refresh';

interface ExtensionRow extends UcmExtension {
  appliance: UcmAppliance;
  ucmStatus: UcmExtensionsSnapshot;
}

export function ExtensionsPage() {
  const fleet = useQuery({
    queryKey: ['ucm-extensions'],
    queryFn: api.ucmExtensions,
    refetchInterval: useLiveCollectorRefetchInterval<UcmExtensionsResponse>(),
  });
  const branches = useQuery({ queryKey: ['branches'], queryFn: api.branches });
  const [branchFilter, setBranchFilter] = useState('all');
  const [search, setSearch] = useState('');
  const branchNames = useMemo(
    () => Object.fromEntries((branches.data?.branches ?? []).map((branch) => [branch.id, branch.name])),
    [branches.data?.branches],
  );
  const extensionRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    const appliances = (fleet.data?.appliances ?? []).filter((appliance) =>
      branchFilter === 'all'
        || (branchFilter === 'unassigned' ? !appliance.branchId : appliance.branchId === branchFilter));
    return appliances.flatMap((appliance): ExtensionRow[] => {
      const status = fleet.data?.snapshots[appliance.id];
      if (!status) return [];
      return status.extensions
        .filter((extension) => !query || [
          extension.extension,
          extension.name ?? '',
          extension.accountType,
          ...extension.addresses,
          appliance.name,
          appliance.branchId ? (branchNames[appliance.branchId] ?? '') : '',
        ].some((value) => value.toLowerCase().includes(query)))
        .map((extension) => ({ ...extension, appliance, ucmStatus: status }));
    });
  }, [branchFilter, branchNames, fleet.data, search]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Extensions"
        description="Names, registered IP addresses, endpoint types, and current call state across every UCM."
        actions={
          <Button variant="outline" size="icon" aria-label="Refresh extensions" disabled={fleet.isFetching} onClick={() => void fleet.refetch()}>
            <RefreshCw className={fleet.isFetching ? 'animate-spin' : ''} />
          </Button>
        }
      />

      {fleet.data && !fleet.data.poller.running ? (
        <Alert>
          <Server className="size-4" />
          <AlertTitle>
            {fleet.data.poller.executionMode === 'on_demand'
              ? 'Live extension collection is on demand'
              : 'Live extension collection is paused'}
          </AlertTitle>
          <AlertDescription>
            Enable scheduled UCM Extension Status collection on the Services page to follow calls live.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <BranchFilter value={branchFilter} onChange={setBranchFilter} branches={branches.data?.branches ?? []} />
        <div className="w-full space-y-2 sm:w-96">
          <Label htmlFor="extension-search">Search extensions</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="extension-search" className="pl-9" value={search} placeholder="Number, name, IP, or UCM" onChange={(event) => setSearch(event.target.value)} />
          </div>
        </div>
      </div>

      {fleet.isLoading ? (
        <div className="flex items-center justify-center py-24"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
      ) : fleet.isError ? (
        <EmptyState icon="Users" title="Cannot load extensions" description="The UCM Extension Status service is unavailable or disabled. Check Services and try again." />
      ) : !fleet.data?.appliances.length ? (
        <EmptyState
          icon="Users"
          title="No UCMs are configured"
          description="Add a UCM connection before extension data can be collected."
          action={<Button asChild size="sm"><Link to="/ucm">Open UCM Fleet</Link></Button>}
        />
      ) : extensionRows.length ? (
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Extension</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Branch / UCM</TableHead>
                <TableHead>Device</TableHead>
                <TableHead>IP address</TableHead>
                <TableHead className="pr-6">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {extensionRows.map((row) => (
                <TableRow key={`${row.ucmId}-${row.extension}`}>
                  <TableCell className="pl-6 font-mono font-medium">{row.extension}</TableCell>
                  <TableCell>{row.name ?? <span className="text-muted-foreground">No name</span>}</TableCell>
                  <TableCell>
                    <p className="text-sm">{row.appliance.branchId ? (branchNames[row.appliance.branchId] ?? 'Unknown branch') : 'Unassigned'}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{row.appliance.name}</p>
                  </TableCell>
                  <TableCell>
                    <p className="text-sm">{row.accountType}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{row.addresses.length ? `${row.addresses.length} registered endpoint${row.addresses.length === 1 ? '' : 's'}` : 'Not registered'}</p>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {row.addresses.length ? row.addresses.map((address) => <div key={address}>{address}</div>) : '—'}
                  </TableCell>
                  <TableCell className="pr-6">
                    <ExtensionStatus state={row.state} />
                    {row.ucmStatus.state !== 'online' ? <p className="mt-1 text-xs text-muted-foreground">Last successful snapshot; UCM {row.ucmStatus.state}</p> : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      ) : (
        <EmptyState
          icon="Users"
          title={search ? 'No matching extensions' : 'No extension data yet'}
          description={search ? 'Try a different number, name, IP address, or branch.' : 'Extension data appears after the UCM Extension Status service completes its first successful poll.'}
        />
      )}

      <Alert>
        <Server className="size-4" />
        <AlertTitle>Device detail reflects the UCM HTTPS API</AlertTitle>
        <AlertDescription>The UCM reports endpoint type and registered IP addresses. Exact handset models require a separate provisioning or device-management integration.</AlertDescription>
      </Alert>
    </div>
  );
}

function BranchFilter({ value, onChange, branches }: { value: string; onChange: (value: string) => void; branches: Array<{ id: string; name: string }> }) {
  return (
    <div className="w-full space-y-2 sm:w-72">
      <Label htmlFor="extension-branch-filter">Filter by UCM branch</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="extension-branch-filter" className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All branches</SelectItem>
          {branches.map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}
          <SelectItem value="unassigned">Unassigned</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

function ExtensionStatus({ state }: { state: UcmExtensionState }) {
  const data: Record<UcmExtensionState, { level: StatusLevel; label: string }> = {
    idle: { level: 'ok', label: 'Idle' },
    'in-use': { level: 'warn', label: 'In use' },
    busy: { level: 'warn', label: 'Busy' },
    ringing: { level: 'maintenance', label: 'Ringing' },
    unavailable: { level: 'critical', label: 'Unavailable' },
    unknown: { level: 'unknown', label: 'Unknown' },
  };
  return <StatusLabel level={data[state].level} text={data[state].label} />;
}
