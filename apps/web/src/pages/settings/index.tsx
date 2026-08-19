import { useState } from 'react';
import { Bell, Blocks, Cable, ChevronRight, Loader2, PanelLeft, Search, ServerCog, ShieldAlert } from 'lucide-react';
import { FEATURE_CATEGORIES, type FeatureCategory } from '@noc/shared';
import { PageHeader } from '@/components/layout/page-header';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/empty-state';
import { Icon } from '@/components/icon';
import { useAuth } from '@/lib/auth';
import { useFeatures } from '@/lib/features';
import { FeatureSettingsCard } from './feature-settings-card';
import { SidebarLayoutEditor } from './sidebar-layout-editor';

const CATEGORY_ICONS: Record<FeatureCategory, typeof ServerCog> = {
  platform: ServerCog,
  monitoring: Blocks,
  integrations: Cable,
  notifications: Bell,
};

/**
 * Every feature's configuration lives here, grouped by category and driven
 * entirely by the shared registry — this page never needs editing when a
 * feature is added.
 */
export function SettingsPage() {
  const { can } = useAuth();
  const { data, isLoading, isError } = useFeatures();
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>(FEATURE_CATEGORIES[0].id);
  const [selectedFeatureId, setSelectedFeatureId] = useState<string | null>(null);
  const canEdit = can('admin');

  const needsSetup = data
    ? data.features.filter((f) => data.state[f.id] && !data.state[f.id]!.configured)
    : [];

  const matches = (category: FeatureCategory) =>
    (data?.features ?? []).filter((feature) => {
      if (feature.category !== category) return false;
      if (!query) return true;
      const haystack = `${feature.name} ${feature.description} ${feature.settings
        .map((s) => s.label)
        .join(' ')}`.toLowerCase();
      return haystack.includes(query.toLowerCase());
    });

  function openFeature(featureId: string, category: FeatureCategory) {
    setQuery('');
    setActiveCategory(category);
    setSelectedFeatureId(featureId);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Configure features and control how they are organized across the portal."
        actions={
          activeCategory !== 'layout' ? <div className="relative w-64">
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-8"
              aria-label="Search settings"
              placeholder="Search settings…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div> : null
        }
      />

      {!canEdit ? (
        <Alert>
          <ShieldAlert className="size-4" />
          <AlertTitle>Read-only</AlertTitle>
          <AlertDescription>
            You can review configuration, but only administrators can change it.
          </AlertDescription>
        </Alert>
      ) : null}

      {needsSetup.length > 0 ? (
        <Alert className="border-status-warn/50 bg-status-warn/10">
          <ShieldAlert className="size-4 text-status-warn" />
          <AlertTitle>{needsSetup.length} feature(s) need configuration</AlertTitle>
          <AlertDescription>
            <span className="flex flex-wrap gap-1.5 pt-1">
              {needsSetup.map((feature) => (
                <button
                  key={feature.id}
                  type="button"
                  onClick={() => openFeature(feature.id, feature.category)}
                >
                  <Badge
                    variant="outline"
                    className="border-status-warn/50 bg-status-warn/15 font-semibold hover:bg-status-warn/25"
                  >
                    {feature.name}
                  </Badge>
                </button>
              ))}
            </span>
          </AlertDescription>
        </Alert>
      ) : null}

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : isError ? (
        <EmptyState
          icon="Plug"
          title="Cannot reach the API"
          description="The settings service is unavailable. Check that the API server is running and try again."
        />
      ) : (
        <Tabs value={activeCategory} onValueChange={setActiveCategory} className="gap-4">
          <div className="overflow-x-auto rounded-xl border bg-card p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <TabsList
              aria-label="Settings sections"
              className="h-11 min-w-max w-full justify-start gap-1 bg-transparent p-0"
            >
              {FEATURE_CATEGORIES.map((category) => {
                const CategoryIcon = CATEGORY_ICONS[category.id];

                return (
                  <TabsTrigger
                    key={category.id}
                    value={category.id}
                    className="h-11 flex-none justify-start rounded-lg px-4 text-muted-foreground shadow-none data-[state=active]:bg-accent data-[state=active]:text-accent-foreground data-[state=active]:shadow-none sm:flex-1"
                  >
                    <CategoryIcon aria-hidden="true" />
                    {category.label}
                  </TabsTrigger>
                );
              })}
              <TabsTrigger
                value="layout"
                className="h-11 flex-none justify-start rounded-lg px-4 text-muted-foreground shadow-none data-[state=active]:bg-accent data-[state=active]:text-accent-foreground data-[state=active]:shadow-none sm:flex-1"
              >
                <PanelLeft aria-hidden="true" />
                Layout
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="layout" className="space-y-5">
            {data ? (
              <SidebarLayoutEditor
                features={data.features.filter((feature) => feature.nav)}
                layout={data.layout}
                canEdit={canEdit}
              />
            ) : null}
          </TabsContent>

          {FEATURE_CATEGORIES.map((category) => {
            const features = matches(category.id);
            const selectedFeature =
              features.find((feature) => feature.id === selectedFeatureId) ?? features[0];

            return (
              <TabsContent key={category.id} value={category.id} className="space-y-5">
                <p className="text-sm text-muted-foreground">{category.description}</p>

                {features.length === 0 ? (
                  <EmptyState
                    icon="Settings"
                    title="Nothing matches your search"
                    description="Try a different term, or switch to another category."
                  />
                ) : (
                  <div className="grid items-start gap-6 xl:grid-cols-[17rem_minmax(0,1fr)]">
                    <div className="xl:sticky xl:top-20">
                      <div className="xl:hidden">
                        <Select
                          value={selectedFeature?.id}
                          onValueChange={setSelectedFeatureId}
                        >
                          <SelectTrigger className="h-11 w-full bg-card">
                            <SelectValue placeholder="Choose a feature" />
                          </SelectTrigger>
                          <SelectContent position="popper" align="start">
                            {features.map((feature) => (
                              <SelectItem key={feature.id} value={feature.id}>
                                <Icon name={feature.icon} className="size-4" />
                                {feature.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <nav
                        aria-label={`${category.label} settings`}
                        className="hidden max-h-[calc(100vh-7rem)] overflow-y-auto rounded-xl border bg-card p-2 xl:block"
                      >
                        <div className="px-2.5 pt-1 pb-2 text-xs font-medium text-muted-foreground">
                          {features.length} {features.length === 1 ? 'feature' : 'features'}
                        </div>
                        <div className="space-y-1">
                          {features.map((feature) => {
                            const selected = selectedFeature?.id === feature.id;
                            const featureState = data?.state[feature.id];

                            return (
                              <button
                                key={feature.id}
                                type="button"
                                aria-current={selected ? 'page' : undefined}
                                aria-controls={`feature-settings-${feature.id}`}
                                onClick={() => setSelectedFeatureId(feature.id)}
                                className={`group flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                                  selected
                                    ? 'bg-accent text-accent-foreground'
                                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                              >
                                <span
                                  className={`flex size-8 shrink-0 items-center justify-center rounded-md ${
                                    selected ? 'bg-background/70 text-foreground' : 'bg-muted text-muted-foreground'
                                  }`}
                                >
                                  <Icon name={feature.icon} className="size-4" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-medium text-foreground">
                                    {feature.name}
                                  </span>
                                  <span className="block text-xs">
                                    {feature.settings.length}{' '}
                                    {feature.settings.length === 1 ? 'setting' : 'settings'}
                                    {featureState && !featureState.configured ? ' · Needs setup' : ''}
                                  </span>
                                </span>
                                <ChevronRight
                                  className={`size-4 shrink-0 transition-transform ${
                                    selected ? 'translate-x-0 text-foreground' : '-translate-x-1 opacity-0 group-hover:translate-x-0 group-hover:opacity-100'
                                  }`}
                                />
                              </button>
                            );
                          })}
                        </div>
                      </nav>
                    </div>

                    {selectedFeature ? (
                      <div
                        key={selectedFeature.id}
                        id={`feature-settings-${selectedFeature.id}`}
                        className="min-w-0 scroll-mt-20"
                      >
                        <FeatureSettingsCard
                          feature={selectedFeature}
                          state={data?.state[selectedFeature.id]}
                          canEdit={canEdit}
                          testable={data?.testable.includes(selectedFeature.id) ?? false}
                        />
                      </div>
                    ) : null}
                  </div>
                )}
              </TabsContent>
            );
          })}
        </Tabs>
      )}
    </div>
  );
}
