import { useEffect, useMemo, useState } from 'react';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { FeatureManifest, SidebarLayout, SidebarSection } from '@noc/shared';
import { Icon } from '@/components/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUpdateSidebarLayout } from '@/lib/features';

const sectionDragId = (sectionId: string) => `section:${sectionId}`;
const featureDragId = (featureId: string) => `feature:${featureId}`;

type DragItem =
  | { type: 'section'; id: string }
  | { type: 'feature'; id: string };

function parseDragId(value: string | number): DragItem | null {
  const [type, ...rest] = String(value).split(':');
  const id = rest.join(':');
  if (!id) return null;
  if (type === 'section' || type === 'feature') return { type, id };
  return null;
}

function SortableFeature({
  feature,
  canEdit,
}: {
  feature: FeatureManifest;
  canEdit: boolean;
}) {
  const {
    attributes,
    isDragging,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({
    id: featureDragId(feature.id),
    data: { type: 'feature', featureId: feature.id },
    disabled: !canEdit,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 px-3 py-3 transition-[background-color,opacity] ${
        isDragging ? 'z-10 bg-accent/70 opacity-35' : 'bg-card'
      }`}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={!canEdit}
        className="shrink-0 cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
        aria-label={`Drag ${feature.name} to reorder or move to another category`}
        {...attributes}
        {...listeners}
      >
        <GripVertical />
      </Button>

      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon name={feature.icon} className="size-4" />
      </span>
      <span className="min-w-0 truncate text-sm font-medium">{feature.name}</span>
    </div>
  );
}

function SortableSection({
  section,
  featureIds,
  featureById,
  canEdit,
  canRemove,
  draggingFeature,
  onRename,
  onRemove,
}: {
  section: SidebarSection;
  featureIds: string[];
  featureById: Map<string, FeatureManifest>;
  canEdit: boolean;
  canRemove: boolean;
  draggingFeature: boolean;
  onRename: (sectionId: string, label: string) => void;
  onRemove: (sectionId: string) => void;
}) {
  const {
    attributes,
    isDragging,
    isOver,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({
    id: sectionDragId(section.id),
    data: { type: 'section', sectionId: section.id },
    disabled: !canEdit,
  });

  return (
    <section
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`overflow-hidden rounded-xl border transition-[border-color,box-shadow,opacity] ${
        isDragging ? 'z-10 opacity-40' : ''
      } ${
        draggingFeature && isOver
          ? 'border-ring shadow-[0_8px_24px_-18px_var(--ring)]'
          : ''
      }`}
    >
      <div className="flex items-center gap-2 bg-muted/40 px-3 py-3">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={!canEdit}
          className="shrink-0 cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
          aria-label={`Drag ${section.label} category to reorder`}
          {...attributes}
          {...listeners}
        >
          <GripVertical />
        </Button>

        <div className="min-w-0 flex-1">
          <Label htmlFor={`section-label-${section.id}`} className="sr-only">
            Sidebar category name
          </Label>
          <Input
            id={`section-label-${section.id}`}
            value={section.label}
            disabled={!canEdit}
            maxLength={60}
            className="h-8 max-w-64 bg-background font-medium"
            onChange={(event) => onRename(section.id, event.target.value)}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {featureIds.length} {featureIds.length === 1 ? 'link' : 'links'}
          </p>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={!canEdit || !canRemove}
          aria-label={`Remove ${section.label} category`}
          onClick={() => onRemove(section.id)}
        >
          <Trash2 />
        </Button>
      </div>

      <SortableContext
        items={featureIds.map(featureDragId)}
        strategy={verticalListSortingStrategy}
      >
        {featureIds.length === 0 ? (
          <div
            className={`flex min-h-16 items-center px-4 text-sm transition-colors ${
              draggingFeature && isOver
                ? 'bg-accent/50 text-accent-foreground'
                : 'bg-card text-muted-foreground'
            }`}
          >
            {draggingFeature && canEdit ? 'Drop link here' : 'No links in this category.'}
          </div>
        ) : (
          <div className="divide-y">
            {featureIds.map((featureId) => {
              const feature = featureById.get(featureId);
              return feature ? (
                <SortableFeature key={feature.id} feature={feature} canEdit={canEdit} />
              ) : null;
            })}
          </div>
        )}
      </SortableContext>
    </section>
  );
}

export function SidebarLayoutEditor({
  features,
  layout,
  canEdit,
}: {
  features: FeatureManifest[];
  layout: SidebarLayout;
  canEdit: boolean;
}) {
  const [draft, setDraft] = useState(layout);
  const [newSectionLabel, setNewSectionLabel] = useState('');
  const [activeDrag, setActiveDrag] = useState<DragItem | null>(null);
  const update = useUpdateSidebarLayout();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => setDraft(layout), [layout]);

  const featureById = useMemo(
    () => new Map(features.map((feature) => [feature.id, feature])),
    [features],
  );
  const dirty = JSON.stringify(draft) !== JSON.stringify(layout);
  const valid = draft.sections.every((section) => section.label.trim().length > 0);

  function featuresIn(sectionId: string): string[] {
    return draft.featureOrder.filter((id) => draft.featureSections[id] === sectionId);
  }

  function renameSection(sectionId: string, label: string) {
    setDraft((current) => ({
      ...current,
      sections: current.sections.map((section) =>
        section.id === sectionId ? { ...section, label } : section,
      ),
    }));
  }

  function addSection() {
    const label = newSectionLabel.trim();
    if (!label) return;
    const base = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'category';
    let id = base;
    let suffix = 2;
    while (draft.sections.some((section) => section.id === id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
    setDraft((current) => ({
      ...current,
      sections: [...current.sections, { id, label }],
    }));
    setNewSectionLabel('');
  }

  function removeSection(sectionId: string) {
    if (draft.sections.length === 1) return;
    const fallback = draft.sections.find((section) => section.id !== sectionId);
    if (!fallback) return;
    setDraft((current) => ({
      ...current,
      sections: current.sections.filter((section) => section.id !== sectionId),
      featureSections: Object.fromEntries(
        Object.entries(current.featureSections).map(([featureId, currentSection]) => [
          featureId,
          currentSection === sectionId ? fallback.id : currentSection,
        ]),
      ),
    }));
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveDrag(parseDragId(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveDrag(null);
    const active = parseDragId(event.active.id);
    const over = event.over ? parseDragId(event.over.id) : null;
    if (!active || !over || active.id === over.id) return;

    setDraft((current) => {
      if (active.type === 'section') {
        const targetSectionId = over.type === 'section'
          ? over.id
          : current.featureSections[over.id];
        if (!targetSectionId || targetSectionId === active.id) return current;

        const from = current.sections.findIndex((section) => section.id === active.id);
        const to = current.sections.findIndex((section) => section.id === targetSectionId);
        if (from < 0 || to < 0) return current;
        return { ...current, sections: arrayMove(current.sections, from, to) };
      }

      const targetSectionId = over.type === 'section'
        ? over.id
        : current.featureSections[over.id];
      if (!targetSectionId) return current;

      const featureSections = {
        ...current.featureSections,
        [active.id]: targetSectionId,
      };
      const featureOrder = current.featureOrder.filter((id) => id !== active.id);

      if (over.type === 'feature') {
        const overIndex = featureOrder.indexOf(over.id);
        if (overIndex < 0) return current;

        const activeRect = event.active.rect.current.translated;
        const isAfter = activeRect
          ? activeRect.top + activeRect.height / 2 > event.over!.rect.top + event.over!.rect.height / 2
          : false;
        featureOrder.splice(overIndex + (isAfter ? 1 : 0), 0, active.id);
      } else {
        let insertAt = featureOrder.length;
        for (let index = featureOrder.length - 1; index >= 0; index -= 1) {
          if (featureSections[featureOrder[index]!] === targetSectionId) {
            insertAt = index + 1;
            break;
          }
        }
        featureOrder.splice(insertAt, 0, active.id);
      }

      return { ...current, featureOrder, featureSections };
    });
  }

  async function save() {
    try {
      await update.mutateAsync(draft);
      toast.success('Sidebar layout saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the arrangement');
    }
  }

  const activeFeature = activeDrag?.type === 'feature'
    ? featureById.get(activeDrag.id)
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Sidebar layout</CardTitle>
        <CardDescription>
          Drag categories to reorder them. Drag links to reorder them or move them between categories.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragCancel={() => setActiveDrag(null)}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={draft.sections.map((section) => sectionDragId(section.id))}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-4">
              {draft.sections.map((section) => (
                <SortableSection
                  key={section.id}
                  section={section}
                  featureIds={featuresIn(section.id)}
                  featureById={featureById}
                  canEdit={canEdit}
                  canRemove={draft.sections.length > 1}
                  draggingFeature={activeDrag?.type === 'feature'}
                  onRename={renameSection}
                  onRemove={removeSection}
                />
              ))}
            </div>
          </SortableContext>

          <DragOverlay dropAnimation={{ duration: 160, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}>
            {activeFeature ? (
              <div className="flex min-w-52 items-center gap-3 rounded-lg border bg-card px-3 py-3 text-card-foreground shadow-lg">
                <GripVertical className="size-4 text-muted-foreground" />
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <Icon name={activeFeature.icon} className="size-4" />
                </span>
                <span className="truncate text-sm font-medium">{activeFeature.name}</span>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>

        <div className="flex flex-col gap-2 rounded-xl border border-dashed p-4 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-2">
            <Label htmlFor="new-sidebar-category">New sidebar category</Label>
            <Input
              id="new-sidebar-category"
              value={newSectionLabel}
              disabled={!canEdit}
              maxLength={60}
              placeholder="e.g. Reports"
              onChange={(event) => setNewSectionLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addSection();
                }
              }}
            />
          </div>
          <Button type="button" variant="outline" disabled={!canEdit || !newSectionLabel.trim()} onClick={addSection}>
            <Plus />
            Add category
          </Button>
        </div>
      </CardContent>

      <CardFooter className="justify-end gap-2 border-t">
        <Button type="button" variant="ghost" disabled={!dirty || update.isPending} onClick={() => setDraft(layout)}>
          Discard
        </Button>
        <Button type="button" disabled={!canEdit || !dirty || !valid || update.isPending} onClick={() => void save()}>
          {update.isPending ? <Loader2 className="animate-spin" /> : null}
          Save arrangement
        </Button>
      </CardFooter>
    </Card>
  );
}
