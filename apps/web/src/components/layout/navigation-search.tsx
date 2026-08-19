import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Command } from 'cmdk';
import { ArrowRight, CornerDownLeft, Search, Settings2 } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { NAV_SECTIONS, hasRole } from '@noc/shared';
import { Icon } from '@/components/icon';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { StatusDot } from '@/components/status';
import { useAuth } from '@/lib/auth';
import { buildNav, useFeatures } from '@/lib/features';

interface Destination {
  label: string;
  description: string;
  path: string;
  icon: ComponentProps<typeof Icon>['name'];
  configured: boolean;
}

export function NavigationSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { data } = useFeatures();

  const groups = useMemo(() => {
    const sections = buildNav(data?.state, user?.role, hasRole, data?.layout);
    const orderedSections = data?.layout.sections ?? NAV_SECTIONS;

    return orderedSections.map((section) => ({
      label: section.label,
      destinations: (sections[section.id] ?? []).map(({ feature, configured }) => ({
        label: feature.nav!.label,
        description: feature.description,
        path: feature.nav!.path,
        icon: feature.nav!.icon,
        configured,
      } satisfies Destination)),
    })).filter((group) => group.destinations.length > 0);
  }, [data?.layout, data?.state, user?.role]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((current) => {
          if (!current) setQuery('');
          return !current;
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const goTo = (path: string) => {
    setOpen(false);
    setQuery('');
    if (location.pathname !== path) navigate(path);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    setQuery('');
  };

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            onClick={() => handleOpenChange(true)}
            tooltip="Search navigation (Ctrl K)"
            className="border border-sidebar-border bg-sidebar-accent/45 hover:bg-sidebar-accent"
          >
            <Search className="size-4" />
            <span>Search</span>
            <kbd className="ml-auto rounded border border-sidebar-border bg-sidebar px-1.5 py-0.5 font-sans text-[10px] leading-none text-sidebar-foreground/65 shadow-xs group-data-[collapsible=icon]:hidden">
              Ctrl K
            </kbd>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>

      <Dialog.Root open={open} onOpenChange={handleOpenChange}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <Dialog.Content className="fixed top-[18vh] left-1/2 z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95">
            <Dialog.Title className="sr-only">Navigate the portal</Dialog.Title>
            <Dialog.Description className="sr-only">
              Search available pages and press Enter to navigate.
            </Dialog.Description>

            <Command
              label="Portal navigation"
              loop
              filter={(value, search, keywords) => {
                const needle = search.trim().toLowerCase();
                if (!needle) return 1;

                const label = value.toLowerCase();
                if (label === needle) return 1;
                if (label.startsWith(needle)) return 0.9;

                const haystack = [label, ...(keywords ?? [])].join(' ').toLowerCase();
                return haystack.includes(needle) ? 0.6 : 0;
              }}
            >
              <div className="flex h-13 items-center gap-3 border-b px-4">
                <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <Command.Input
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onValueChange={setQuery}
                  placeholder="Search pages…"
                  className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
                <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground shadow-xs">
                  Esc
                </kbd>
              </div>

              <Command.List className="max-h-[min(22rem,55vh)] overflow-y-auto overscroll-contain p-2">
                <Command.Empty className="px-4 py-10 text-center text-sm text-muted-foreground">
                  No matching page found.
                </Command.Empty>

                {groups.map((group) => (
                  <Command.Group
                    key={group.label}
                    heading={group.label}
                    className="pb-2 text-sm [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
                  >
                    {group.destinations.map((destination) => (
                      <Command.Item
                        key={destination.path}
                        value={destination.label}
                        keywords={[destination.description, destination.path, group.label]}
                        onSelect={() => goTo(destination.path)}
                        className="group flex cursor-default items-center gap-3 rounded-md px-2 py-2.5 outline-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground group-data-[selected=true]:text-foreground">
                          <Icon name={destination.icon} className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 font-medium">
                            {destination.label}
                            {!destination.configured ? (
                              <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
                                <StatusDot level="warn" />
                                Needs setup
                              </span>
                            ) : null}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {destination.description}
                          </span>
                        </span>
                        <span className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
                          {destination.path}
                          <ArrowRight className="size-3.5 opacity-0 transition-opacity group-data-[selected=true]:opacity-100" />
                        </span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                ))}

                <Command.Group
                  heading="Configuration"
                  className="text-sm [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
                >
                  <Command.Item
                    value="Settings"
                    keywords={['configuration', 'preferences', '/settings']}
                    onSelect={() => goTo('/settings')}
                    className="group flex cursor-default items-center gap-3 rounded-md px-2 py-2.5 outline-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground group-data-[selected=true]:text-foreground">
                      <Settings2 className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">Settings</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        Configure portal features and integrations.
                      </span>
                    </span>
                    <span className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
                      /settings
                      <ArrowRight className="size-3.5 opacity-0 transition-opacity group-data-[selected=true]:opacity-100" />
                    </span>
                  </Command.Item>
                </Command.Group>
              </Command.List>

              <div className="hidden h-10 items-center gap-4 border-t px-4 text-[11px] text-muted-foreground sm:flex">
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans shadow-xs">↑↓</kbd>
                  Select
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="rounded border bg-muted p-1 font-sans shadow-xs">
                    <CornerDownLeft className="size-3" />
                  </kbd>
                  Open
                </span>
              </div>
            </Command>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
