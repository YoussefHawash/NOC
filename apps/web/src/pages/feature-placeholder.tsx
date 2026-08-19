import { Link } from 'react-router-dom';
import { getFeature } from '@noc/shared';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/empty-state';

/**
 * The scaffold every new feature page starts from.
 *
 * Replace a placeholder with the real page when you build the feature — the
 * route, sidebar entry and settings section already exist, so all that is left
 * is the view itself.
 */
export function FeaturePlaceholder({
  featureId,
  hint,
}: {
  featureId: string;
  hint?: string;
}) {
  const feature = getFeature(featureId);
  if (!feature) return null;

  return (
    <div className="space-y-6">
      <PageHeader title={feature.nav?.label ?? feature.name} description={feature.description} />
      <EmptyState
        icon={feature.icon}
        title={`${feature.name} is ready to be built`}
        description={
          hint ??
          `This page is wired up and permission-checked. Configure ${feature.name.toLowerCase()} in Settings, then replace this placeholder with the real view.`
        }
        action={
          <Button asChild variant="outline" size="sm">
            <Link to={`/settings#${feature.id}`}>Open {feature.name} settings</Link>
          </Button>
        }
      />
    </div>
  );
}
