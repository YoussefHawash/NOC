import { Outlet, useLocation } from 'react-router-dom';
import { navFeatures } from '@noc/shared';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { Badge } from '@/components/ui/badge';
import { AppSidebar } from '@/components/layout/app-sidebar';
import { ThemeToggle } from '@/components/theme-toggle';
import { StatusDot } from '@/components/status';
import { useAuth } from '@/lib/auth';
import { useFeatures } from '@/lib/features';

/** Resolves the current route to a human title for the header. */
function useCurrentTitle(): string {
  const { pathname } = useLocation();
  if (pathname.startsWith('/settings')) return 'Settings';
  const match = navFeatures()
    .filter((f) => f.nav)
    .sort((a, b) => b.nav!.path.length - a.nav!.path.length)
    .find((f) => (f.nav!.path === '/' ? pathname === '/' : pathname.startsWith(f.nav!.path)));
  return match?.nav?.label ?? 'NOC Portal';
}

export function AppShell() {
  const title = useCurrentTitle();
  const { user, session } = useAuth();
  const { isError } = useFeatures();

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 pr-4 pl-14 backdrop-blur md:px-4">
          <h2 className="text-sm font-medium">{title}</h2>

          <div className="ml-auto flex items-center gap-3">
            {/* API reachability is always visible: an NOC that lies about its
                own health is worse than one that says nothing. */}
            <span className="hidden items-center gap-2 text-xs text-muted-foreground sm:inline-flex">
              <StatusDot level={isError ? 'critical' : 'ok'} />
              {isError ? 'API unreachable' : 'API connected'}
            </span>
            {session?.authMode === 'dev' ? (
              <Badge variant="outline" className="text-[10px] uppercase">
                Dev auth
              </Badge>
            ) : null}
            {user?.source === 'local' ? (
              <Badge variant="outline" className="text-[10px] uppercase">
                Local admin
              </Badge>
            ) : null}
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 space-y-6 p-4 md:p-6">
          <Outlet />
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
