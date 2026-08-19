import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/empty-state';
import { Icon } from '@/components/icon';
import { StatusLabel } from '@/components/status';
import { useAuth } from '@/lib/auth';
import type { IconName } from '@noc/shared';

/**
 * Fleet overview. Deliberately shows "—" instead of invented numbers: an NOC
 * dashboard that guesses is worse than one that admits it has no data yet.
 */
const TILES: Array<{ label: string; icon: IconName; hint: string }> = [
  { label: 'Branches', icon: 'Building2', hint: 'Sites being monitored' },
  { label: 'Active alerts', icon: 'TriangleAlert', hint: 'Unacknowledged' },
  { label: 'Availability', icon: 'Activity', hint: 'Last 24 hours' },
];

export function DashboardPage() {
  const { user } = useAuth();
  const firstName = user?.name.split(' ')[0] ?? 'there';

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Good to see you, ${firstName}`}
        description="Fleet health across every branch. Connect a data source to start collecting."
        actions={
          <Button asChild variant="outline">
            <Link to="/settings">
              Configure sources
              <ArrowUpRight className="size-4" />
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {TILES.map((tile) => (
          <Card key={tile.label}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardDescription>{tile.label}</CardDescription>
                <Icon name={tile.icon} className="size-4 text-muted-foreground" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight text-muted-foreground">—</div>
              <p className="mt-1 text-xs text-muted-foreground">{tile.hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Branch status</CardTitle>
            <CardDescription>Every site, ordered by operational status.</CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon="Building2"
              title="No branches yet"
              description="Add your first site or connect the portal to your existing inventory system."
              action={
                <Button asChild size="sm">
                  <Link to="/settings#branches">Set up inventory</Link>
                </Button>
              }
              className="border-0 py-10"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent alerts</CardTitle>
            <CardDescription>Newest first.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <EmptyState
              icon="TriangleAlert"
              title="All quiet"
              description="Alerts will stream in here once monitoring is collecting data."
              className="border-0 py-10"
            />
            <div className="flex items-center justify-between border-t pt-4 text-sm">
              <StatusLabel level="unknown" text="Collector idle" />
              <Link to="/settings#telemetry-ingest" className="text-xs text-primary hover:underline">
                Configure
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
