import { Link, useLocation } from 'react-router-dom';
import { ChevronsUpDown, LogOut, Settings2, ShieldCheck, UserRound } from 'lucide-react';
import { NAV_SECTIONS, hasRole } from '@noc/shared';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Icon } from '@/components/icon';
import { StatusDot } from '@/components/status';
import { NavigationSearch } from '@/components/layout/navigation-search';
import { useAuth } from '@/lib/auth';
import { buildNav, useFeatures } from '@/lib/features';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function AppSidebar() {
  const location = useLocation();
  const { user, logout } = useAuth();
  const { data } = useFeatures();

  const platform = data?.state['platform']?.values;
  const portalName = (platform?.['portalName'] as string) || 'NOC Portal';
  const organization = (platform?.['organizationName'] as string) || '';
  const environment = (platform?.['environment'] as string) || 'production';
  const logo = typeof platform?.['logo'] === 'string' ? platform['logo'] : '';

  const sections = buildNav(data?.state, user?.role, hasRole, data?.layout);
  const orderedSections = data?.layout.sections ?? NAV_SECTIONS;
  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  return (
    <>
      <SidebarTrigger className="fixed top-3 left-3 z-20 size-8 md:hidden" />

      <Sidebar collapsible="icon" className="border-r">
        <SidebarHeader className="h-14 justify-center border-b">
          <div className="flex min-w-0 items-center gap-1 group-data-[collapsible=icon]:justify-center">
            <SidebarMenu className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" asChild>
                  <Link to="/">
                    {logo ? (
                      <img
                        src={logo}
                        alt=""
                        className="aspect-square size-8 rounded-lg border bg-background object-contain p-1"
                      />
                    ) : (
                      <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                        <Icon name="Activity" className="size-4" />
                      </div>
                    )}
                    <div className="grid flex-1 text-left leading-tight">
                      <span className="truncate font-semibold">{portalName}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {organization || 'Network Operations'}
                      </span>
                    </div>
                    {environment !== 'production' ? (
                      <Badge variant="outline" className="hidden text-[10px] uppercase group-data-[state=expanded]:inline-flex">
                        {environment}
                      </Badge>
                    ) : null}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
            <SidebarTrigger className="size-8 shrink-0" />
          </div>
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup className="pb-0">
            <NavigationSearch />
          </SidebarGroup>
          {orderedSections.map((section) => {
            const entries = sections[section.id];
            if (!entries?.length) return null;

            return (
              <SidebarGroup key={section.id}>
                <SidebarGroupLabel>{section.label}</SidebarGroupLabel>
                <SidebarMenu>
                  {entries.map(({ feature, configured }) => (
                    <SidebarMenuItem key={feature.id}>
                      <SidebarMenuButton
                        asChild
                        isActive={isActive(feature.nav!.path)}
                        tooltip={feature.nav!.label}
                      >
                        <Link to={feature.nav!.path}>
                          <Icon name={feature.nav!.icon} className="size-4" />
                          <span>{feature.nav!.label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {/* A feature missing required settings is flagged, not hidden. */}
                      {!configured ? (
                        <SidebarMenuBadge title="Needs configuration">
                          <StatusDot level="warn" />
                        </SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            );
          })}
        </SidebarContent>

        <SidebarFooter>
          <SidebarSeparator />
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={isActive('/settings')} tooltip="Settings">
                <Link to="/settings">
                  <Settings2 className="size-4" />
                  <span>Settings</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>

            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton size="lg" tooltip={user?.name ?? 'Account'}>
                    <Avatar className="size-8 rounded-lg">
                      <AvatarFallback className="rounded-lg text-xs">
                        {user ? initials(user.name) : <UserRound className="size-4" />}
                      </AvatarFallback>
                    </Avatar>
                    <div className="grid flex-1 text-left leading-tight">
                      <span className="truncate text-sm font-medium">{user?.name ?? 'Signed out'}</span>
                      <span className="truncate text-xs text-muted-foreground">{user?.email}</span>
                    </div>
                    <ChevronsUpDown className="ml-auto size-4" />
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="right" align="end" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col gap-1">
                      <span className="text-sm font-medium">{user?.name}</span>
                      <span className="text-xs text-muted-foreground">{user?.email}</span>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled>
                    <ShieldCheck className="size-4" />
                    <span className="capitalize">{user?.role ?? 'viewer'}</span>
                    <Badge variant="secondary" className="ml-auto text-[10px] uppercase">
                      {user?.source === 'entra' ? 'SSO' : (user?.source ?? 'local')}
                    </Badge>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => void logout()}>
                    <LogOut className="size-4" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>

      </Sidebar>
    </>
  );
}
