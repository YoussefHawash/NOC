import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/empty-state';

export function NotFoundPage() {
  return (
    <EmptyState
      icon="Globe"
      title="Page not found"
      description="That route does not exist in this portal. It may have been renamed, or the feature is disabled."
      action={
        <Button asChild size="sm">
          <Link to="/">Back to dashboard</Link>
        </Button>
      }
    />
  );
}
