import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  navFeatures,
  type SidebarLayout,
  type FeatureManifest,
  type FeatureState,
  type Role,
  type SettingValue,
} from '@noc/shared';
import { api } from './api';

const FEATURES_KEY = ['features'];

export function useFeatures() {
  return useQuery({
    queryKey: FEATURES_KEY,
    queryFn: api.features,
    staleTime: 30_000,
  });
}

export function useUpdateFeature() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...payload
    }: {
      id: string;
      values?: Record<string, SettingValue>;
      enabled?: boolean;
    }) => api.updateFeature(id, payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: FEATURES_KEY }),
  });
}

export function useTestConnection() {
  return useMutation({ mutationFn: (id: string) => api.testFeature(id) });
}

export function useUpdateSidebarLayout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (layout: SidebarLayout) => api.updateSidebarLayout(layout),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: FEATURES_KEY }),
  });
}

export interface NavEntry {
  feature: FeatureManifest;
  enabled: boolean;
  configured: boolean;
}

/**
 * The sidebar is derived, never hand-written: every feature with a `nav` block
 * that is enabled and permitted for this user shows up automatically.
 */
export function buildNav(
  state: Record<string, FeatureState> | undefined,
  role: Role | undefined,
  rank: (a: Role, b: Role) => boolean,
  layout?: SidebarLayout,
): Record<string, NavEntry[]> {
  const sections: Record<string, NavEntry[]> = {};

  const order = new Map(layout?.featureOrder.map((id, index) => [id, index]) ?? []);
  const features = navFeatures().sort((a, b) => {
    const aOrder = order.get(a.id);
    const bOrder = order.get(b.id);
    if (aOrder !== undefined || bOrder !== undefined) {
      return (aOrder ?? Number.MAX_SAFE_INTEGER) - (bOrder ?? Number.MAX_SAFE_INTEGER);
    }
    return a.nav!.order - b.nav!.order;
  });

  for (const feature of features) {
    const featureState = state?.[feature.id];
    const enabled = featureState?.enabled ?? feature.enabledByDefault;
    if (!enabled) continue;

    const minRole = feature.nav!.minRole;
    if (minRole && (!role || !rank(role, minRole))) continue;

    const section = layout?.featureSections[feature.id] ?? feature.nav!.section;
    (sections[section] ??= []).push({
      feature,
      enabled,
      configured: featureState?.configured ?? true,
    });
  }

  return sections;
}
