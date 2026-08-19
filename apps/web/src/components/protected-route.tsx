import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import type { Role } from '@noc/shared';
import { useAuth } from '@/lib/auth';
import { EmptyState } from '@/components/empty-state';

export function ProtectedRoute({ children, role }: { children: ReactNode; role?: Role }) {
  const { user, isLoading, can } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (role && !can(role)) {
    return (
      <EmptyState
        icon="ShieldCheck"
        title="You don't have access to this page"
        description={`This area requires the ${role} role. Ask an administrator to grant it in Entra ID.`}
      />
    );
  }

  return <>{children}</>;
}
